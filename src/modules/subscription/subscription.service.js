const crypto = require("crypto");
const Subscription = require("./subscription.model");
const User = require("../user/user.model");
const cashfreeService = require("../payment/cashfree.service");
const {
  FOUNDER_PLANS,
  INVESTOR_PLANS,
  ADDONS,
  planForRole,
} = require("./subscription.constants");
const ApiError = require("../../utils/ApiError");

const activate = async (sub) => {
  const now = new Date();
  sub.status = "active";
  sub.startedAt = now;

  const user = await User.findById(sub.userId);
  if (!user) throw new ApiError(404, "User not found");

  if (sub.itemType === "addon") {
    const expiresAt = new Date(now.getTime() + sub.durationDays * 86400 * 1000);
    sub.expiresAt = expiresAt;
    await sub.save();

    if (!user.subscription) user.subscription = {};
    if (!user.subscription.addons) {
      user.subscription.addons = { capTableUnlocked: false, pitchBoostUntil: null };
    }

    if (sub.addonId === "cap_table") {
      user.subscription.addons.capTableUnlocked = true;
    } else if (sub.addonId === "pitch_boost") {
      user.subscription.addons.pitchBoostUntil = expiresAt;
    }
    await user.save({ validateBeforeSave: false });
    return sub;
  }

  const expiresAt = new Date(now.getTime() + sub.durationDays * 86400 * 1000);
  sub.expiresAt = expiresAt;
  await sub.save();

  user.subscription = {
    plan: sub.planId,
    status: "active",
    startedAt: now,
    expiresAt,
    addons: user.subscription?.addons || { capTableUnlocked: false, pitchBoostUntil: null },
  };

  user.pitchRequestsUsedThisMonth = 0;
  user.investorContactsUsedThisMonth = 0;
  user.conciergeIntrosUsedThisMonth = 0;
  user.freeChatsUsedThisMonth = 0;
  user.quotaResetAt = new Date(now.getTime() + 30 * 86400 * 1000);

  await user.save({ validateBeforeSave: false });
  return sub;
};

const getMine = async (userId) => {
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, "User not found");

  const s = user.subscription || {};
  if (
    s.status === "active" &&
    s.expiresAt &&
    new Date(s.expiresAt) <= new Date()
  ) {
    user.subscription.plan = user.role === "founder" ? "launchpad" : "free";
    user.subscription.status = "expired";
    await user.save({ validateBeforeSave: false });
  }

  const currentPlanId = user.subscription?.plan || (user.role === "founder" ? "launchpad" : "free");
  const plan = planForRole(user.role, currentPlanId);
  const badgeInfo = user.getBadgeInfo ? user.getBadgeInfo() : {};

  return {
    subscription: user.subscription,
    plan,
    badgeInfo,
    usage: {
      pitchRequestsUsed: user.pitchRequestsUsedThisMonth || 0,
      investorContactsUsed: user.investorContactsUsedThisMonth || 0,
      conciergeIntrosUsed: user.conciergeIntrosUsedThisMonth || 0,
      freeChatsUsed: user.freeChatsUsedThisMonth || 0,
      quotaResetAt: user.quotaResetAt,
    },
    founderPlans: FOUNDER_PLANS,
    addons: ADDONS,
  };
};

const createOrder = async (userId, { planId } = {}) => {
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, "User not found");

  let plan;
  if (user.role === "founder") {
    const targetPlanId = planId || "growth";
    plan = FOUNDER_PLANS[targetPlanId];
    if (!plan) throw new ApiError(400, "Invalid founder plan selected");
  } else {

    throw new ApiError(400, "Investor subscriptions are currently unavailable");
  }

  if (plan.price === 0) {
    user.subscription = {
      plan: plan.id,
      status: "active",
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 86400 * 1000),
      addons: user.subscription?.addons || { capTableUnlocked: false, pitchBoostUntil: null },
    };
    await user.save({ validateBeforeSave: false });
    return { activated: true, plan };
  }

  const sub = await Subscription.create({
    userId,
    planId: plan.id,
    itemType: "subscription",
    amount: plan.price,
    durationDays: plan.durationDays,
    status: "pending",
  });

  const orderId = `sub_${sub._id.toString().slice(-6)}_${Date.now().toString(36)}`;
  const cfOrder = await cashfreeService.createOrder({
    orderId,
    orderAmount: plan.price,
    orderCurrency: "INR",
    customerDetails: {
      customerId: user._id.toString(),
      customerName: user.fullName || user.name || "Subscriber",
      customerEmail: user.email,
      customerPhone: user.phone || user.phoneNumber || "9999999999",
    },
    orderNote: `Subscription: ${plan.name}`,
  });

  sub.orderId = cfOrder.order_id;
  sub.razorpayOrderId = cfOrder.order_id;
  sub.paymentSessionId = cfOrder.payment_session_id;
  await sub.save();

  return {
    subscription: sub,
    orderId: cfOrder.order_id,
    paymentSessionId: cfOrder.payment_session_id,
    environment: cfOrder.environment,
    order: {
      id: cfOrder.order_id,
      amount: Math.round(plan.price * 100),
      currency: "INR",
      paymentSessionId: cfOrder.payment_session_id,
      environment: cfOrder.environment,
    },
  };
};

const createAddonOrder = async (userId, { addonId }) => {
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, "User not found");

  const addon = ADDONS[addonId];
  if (!addon) throw new ApiError(400, "Invalid add-on selected");

  const sub = await Subscription.create({
    userId,
    planId: addon.id,
    itemType: "addon",
    addonId: addon.id,
    amount: addon.price,
    durationDays: addon.durationDays || 3650,
    status: "pending",
  });

  const orderId = `addon_${sub._id.toString().slice(-6)}_${Date.now().toString(36)}`;
  const cfOrder = await cashfreeService.createOrder({
    orderId,
    orderAmount: addon.price,
    orderCurrency: "INR",
    customerDetails: {
      customerId: user._id.toString(),
      customerName: user.fullName || user.name || "Subscriber",
      customerEmail: user.email,
      customerPhone: user.phone || user.phoneNumber || "9999999999",
    },
    orderNote: `Add-on: ${addon.name}`,
  });

  sub.orderId = cfOrder.order_id;
  sub.razorpayOrderId = cfOrder.order_id;
  sub.paymentSessionId = cfOrder.payment_session_id;
  await sub.save();

  return {
    subscription: sub,
    orderId: cfOrder.order_id,
    paymentSessionId: cfOrder.payment_session_id,
    environment: cfOrder.environment,
    addon,
    order: {
      id: cfOrder.order_id,
      amount: Math.round(addon.price * 100),
      currency: "INR",
      paymentSessionId: cfOrder.payment_session_id,
      environment: cfOrder.environment,
    },
  };
};

const verifyPayment = async (payload = {}) => {
  const {
    subscriptionId,
    orderId,
    paymentId,
    razorpayOrderId,
    razorpayPaymentId,
  } = payload;

  const sub = await Subscription.findById(subscriptionId);
  if (!sub) throw new ApiError(404, "Subscription transaction not found");

  if (sub.status === "active") {
    return sub;
  }

  const requestedOrderId = orderId || razorpayOrderId;
  if (sub.orderId && requestedOrderId && requestedOrderId !== sub.orderId) {
    throw new ApiError(400, "Order ID mismatch for subscription payment");
  }

  const effectiveOrderId = sub.orderId || sub.razorpayOrderId || requestedOrderId;
  const effectivePaymentId = paymentId || razorpayPaymentId;
  if (!effectiveOrderId) {
    throw new ApiError(400, "Missing order ID for subscription verification");
  }

  const cfVerify = await cashfreeService.verifyPayment(effectiveOrderId, sub.amount, "INR");
  if (!cfVerify || !cfVerify.isPaid) {
    if (cfVerify?.isTerminalFailure) {
      sub.status = "failed";
      await sub.save();
    }
    throw new ApiError(400, "Cashfree payment verification failed for subscription");
  }

  sub.cfPaymentId = cfVerify.paymentId || effectivePaymentId || `cf_sub_${Date.now()}`;
  sub.razorpayPaymentId = sub.cfPaymentId;
  await activate(sub);
  return sub;
};

const cancel = async (userId) => {
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, "User not found");
  user.subscription = {
    plan: user.role === "founder" ? "launchpad" : "free",
    status: "cancelled",
    startedAt: user.subscription?.startedAt,
    expiresAt: user.subscription?.expiresAt,
    addons: user.subscription?.addons || { capTableUnlocked: false, pitchBoostUntil: null },
  };
  await user.save({ validateBeforeSave: false });
  return user.subscription;
};

module.exports = {
  getMine,
  createOrder,
  createAddonOrder,
  verifyPayment,
  cancel,
  activate,
};

