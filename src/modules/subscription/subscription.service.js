const crypto = require("crypto");
const Subscription = require("./subscription.model");
const User = require("../user/user.model");
const {
  FOUNDER_PLANS,
  INVESTOR_PLANS,
  ADDONS,
  planForRole,
} = require("./subscription.constants");
const ApiError = require("../../utils/ApiError");

let razorpayClient = null;
const getRazorpay = () => {
  if (razorpayClient) return razorpayClient;
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    return null;
  }
  const Razorpay = require("razorpay");
  razorpayClient = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
  return razorpayClient;
};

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
    // Investor subscription disabled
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

  const razorpay = getRazorpay();
  if (!razorpay) {
    const active = await activate(sub);
    return {
      subscription: active,
      activated: true,
    };
  }

  const order = await razorpay.orders.create({
    amount: Math.round(plan.price * 100),
    currency: "INR",
    receipt: `sub_${sub._id}`,
    notes: { subscriptionId: sub._id.toString(), userId: userId.toString(), planId: plan.id },
  });

  sub.razorpayOrderId = order.id;
  await sub.save();
  return { subscription: sub, order, keyId: process.env.RAZORPAY_KEY_ID };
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

  const razorpay = getRazorpay();
  if (!razorpay) {
    const active = await activate(sub);
    return {
      subscription: active,
      activated: true,
      addon,
    };
  }

  const order = await razorpay.orders.create({
    amount: Math.round(addon.price * 100),
    currency: "INR",
    receipt: `addon_${sub._id}`,
    notes: { subscriptionId: sub._id.toString(), userId: userId.toString(), addonId: addon.id },
  });

  sub.razorpayOrderId = order.id;
  await sub.save();
  return { subscription: sub, order, keyId: process.env.RAZORPAY_KEY_ID, addon };
};

const verifyPayment = async ({
  subscriptionId,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
}) => {
  const sub = await Subscription.findById(subscriptionId);
  if (!sub) throw new ApiError(404, "Subscription transaction not found");

  if (sub.status === "active" && sub.razorpayPaymentId === razorpayPaymentId) {
    return sub;
  }
  if (sub.razorpayOrderId && sub.razorpayOrderId !== razorpayOrderId) {
    throw new ApiError(400, "Order ID mismatch");
  }

  if (process.env.RAZORPAY_KEY_SECRET) {
    const expected = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest("hex");

    if (expected !== razorpaySignature) {
      sub.status = "failed";
      await sub.save();
      throw new ApiError(400, "Invalid payment signature");
    }
  }

  sub.razorpayPaymentId = razorpayPaymentId || `pay_dev_${Date.now()}`;
  sub.razorpaySignature = razorpaySignature || "dev_signature";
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

