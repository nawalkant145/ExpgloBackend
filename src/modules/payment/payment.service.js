const mongoose = require("mongoose");
const { v4: uuidv4 } = require("uuid");
const Payment = require("./payment.model");
const PaymentWebhookEvent = require("./paymentWebhookEvent.model");
const Course = require("../course/course.model");
const User = require("../user/user.model");
const Enrollment = require("../enrollment/enrollment.model");
const enrollmentService = require("../enrollment/enrollment.service");
const cashfreeService = require("./cashfree.service");
const ApiError = require("../../utils/ApiError");

const sanitizeNullSparseFields = async () => {
  try {
    await Payment.updateMany({ razorpayPaymentId: null }, { $unset: { razorpayPaymentId: "" } });
    await Payment.updateMany({ cfPaymentId: null }, { $unset: { cfPaymentId: "" } });
    await Payment.updateMany({ claimToken: null }, { $unset: { claimToken: "" } });
  } catch (err) {
    console.warn("[Payment DB Migration Warning] Could not sanitize null sparse fields:", err.message);
  }
};
sanitizeNullSparseFields();

const buildPendingOrderResponse = (pendingOrder, fallbackEnv) => {
  const orderId = pendingOrder.orderId || pendingOrder.razorpayOrderId;
  const environment = pendingOrder.environment || fallbackEnv;
  const currency = pendingOrder.currency || "INR";

  return {
    success: true,
    orderId,
    paymentSessionId: pendingOrder.paymentSessionId,
    environment,
    amount: pendingOrder.amount,
    currency,
    order: {
      id: orderId,
      amount: pendingOrder.amount,
      currency,
      paymentSessionId: pendingOrder.paymentSessionId,
      environment,
    },
    paymentId: pendingOrder._id,
    reusedPendingOrder: true,
  };
};

const createCourseOrder = async (user, courseId) => {
  if (!user || !user._id) {
    throw new ApiError(401, "Authentication required");
  }

  if (user.role === "admin") {
    throw new ApiError(403, "Admins cannot purchase courses. Admin role has direct management access.");
  }

  if (!courseId || !mongoose.Types.ObjectId.isValid(courseId)) {
    throw new ApiError(400, "Invalid course ID format.");
  }

  const course = await Course.findById(courseId);
  if (!course) {
    throw new ApiError(404, "Course not found. Please refresh the page and try again.");
  }

  if (course.status === "deleted") {
    throw new ApiError(404, "This course is no longer available.");
  }

  if (course.status !== "published") {
    throw new ApiError(400, `This course is not available for purchase yet (status: ${course.status}).`);
  }

  const existingEnrollment = await Enrollment.findOne({ userId: user._id, courseId, status: "active" });
  if (existingEnrollment) {
    throw new ApiError(400, "You are already enrolled in this course.");
  }

  const rawPrice = Number(course.price);
  if (isNaN(rawPrice) || rawPrice < 0) {
    throw new ApiError(400, "Invalid course price configuration.");
  }
  const amountInRupees = rawPrice > 10000 && Number.isInteger(rawPrice) ? rawPrice / 100 : rawPrice;
  const amountInPaise = Math.round(amountInRupees * 100);

  if (amountInPaise <= 0) {
    const enrollment = await enrollmentService.purchaseAndEnroll(user, courseId, {
      transactionId: `FREE_${Date.now()}`,
      paymentMethod: "Free Access",
      amount: 0,
    });
    return { isFree: true, enrollment };
  }

  if (amountInPaise < 100) {
    throw new ApiError(400, "Payment amount must be at least ₹1.");
  }

  const { environment: currentEnv } = cashfreeService.getCashfreeConfig();
  const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000);
  const pendingOrder = await Payment.findOne({
    userId: user._id,
    courseId,
    status: "created",
    environment: currentEnv,
    paymentSessionId: { $exists: true, $nin: ["", null], $not: /^session_mock_/ },
    createdAt: { $gte: fifteenMinsAgo },
  }).sort({ createdAt: -1 });

  if (pendingOrder && pendingOrder.amount === amountInPaise && pendingOrder.paymentSessionId) {
    return buildPendingOrderResponse(pendingOrder, currentEnv);
  }

  const orderId = `crs_${courseId.toString().slice(-6)}_${Date.now().toString(36)}`;
  const order = await cashfreeService.createOrder({
    orderId,
    orderAmount: amountInRupees,
    orderCurrency: "INR",
    customerDetails: {
      customerId: user._id.toString(),
      customerName: user.fullName || user.name || "Student",
      customerEmail: user.email,
      customerPhone: user.phone || user.phoneNumber || "9999999999",
    },
    orderNote: `Course Enrollment: ${course.title || "Course"}`,
  });

  const paymentRecord = await Payment.create({
    userId: user._id,
    courseId,
    orderId: order.order_id,
    razorpayOrderId: order.order_id,
    paymentSessionId: order.payment_session_id,
    environment: order.environment,
    amount: amountInPaise,
    currency: "INR",
    receipt: order.order_id,
    status: "created",
    isGuest: false,
  });

  return {
    success: true,
    orderId: order.order_id,
    paymentSessionId: order.payment_session_id,
    environment: order.environment,
    amount: amountInPaise,
    currency: "INR",
    order: {
      id: order.order_id,
      amount: amountInPaise,
      currency: "INR",
      paymentSessionId: order.payment_session_id,
      environment: order.environment,
    },
    paymentId: paymentRecord._id,
  };
};

const guestCreateCourseOrder = async (courseId) => {
  if (!courseId || !mongoose.Types.ObjectId.isValid(courseId)) {
    throw new ApiError(400, "Invalid course ID format.");
  }

  const course = await Course.findById(courseId);
  if (!course) {
    throw new ApiError(404, "Course not found. Please refresh the page and try again.");
  }

  if (course.status === "deleted") {
    throw new ApiError(404, "This course is no longer available.");
  }

  if (course.status !== "published") {
    throw new ApiError(400, `This course is not available for purchase yet (status: ${course.status}).`);
  }

  const rawPrice = Number(course.price);
  if (isNaN(rawPrice) || rawPrice < 0) {
    throw new ApiError(400, "Invalid course price configuration.");
  }
  const amountInRupees = rawPrice > 10000 && Number.isInteger(rawPrice) ? rawPrice / 100 : rawPrice;
  const amountInPaise = Math.round(amountInRupees * 100);

  if (amountInPaise <= 0) {
    throw new ApiError(400, "Free courses require account sign-up before enrollment.");
  }

  if (amountInPaise < 100) {
    throw new ApiError(400, "Payment amount must be at least ₹1.");
  }

  const { environment: currentEnv } = cashfreeService.getCashfreeConfig();
  const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000);
  const pendingGuestOrder = await Payment.findOne({
    userId: null,
    courseId,
    status: "created",
    isGuest: true,
    environment: currentEnv,
    paymentSessionId: { $exists: true, $nin: ["", null], $not: /^session_mock_/ },
    createdAt: { $gte: fifteenMinsAgo },
  }).sort({ createdAt: -1 });

  if (pendingGuestOrder && pendingGuestOrder.amount === amountInPaise && pendingGuestOrder.paymentSessionId) {
    return buildPendingOrderResponse(pendingGuestOrder, currentEnv);
  }

  const orderId = `g_crs_${courseId.toString().slice(-6)}_${Date.now().toString(36)}`;
  const order = await cashfreeService.createOrder({
    orderId,
    orderAmount: amountInRupees,
    orderCurrency: "INR",
    customerDetails: {
      customerId: `guest_${Date.now()}`,
      customerName: "Guest Student",
      customerEmail: "guest@expglo.com",
      customerPhone: "9999999999",
    },
    orderNote: `Guest Enrollment: ${course.title || "Course"}`,
  });

  const paymentRecord = await Payment.create({
    userId: null,
    courseId,
    orderId: order.order_id,
    razorpayOrderId: order.order_id,
    paymentSessionId: order.payment_session_id,
    environment: order.environment,
    amount: amountInPaise,
    currency: "INR",
    receipt: order.order_id,
    status: "created",
    isGuest: true,
  });

  return {
    success: true,
    orderId: order.order_id,
    paymentSessionId: order.payment_session_id,
    environment: order.environment,
    amount: amountInPaise,
    currency: "INR",
    order: {
      id: order.order_id,
      amount: amountInPaise,
      currency: "INR",
      paymentSessionId: order.payment_session_id,
      environment: order.environment,
    },
    paymentId: paymentRecord._id,
  };
};

const fulfillSuccessfulPayment = async (orderId, paymentId, paymentMethod = "Cashfree Checkout") => {
  const payment = await Payment.findOne({
    $or: [{ orderId }, { razorpayOrderId: orderId }],
  });
  if (!payment) {
    throw new ApiError(404, "Payment record not found for order");
  }

  if (payment.status === "captured" || payment.status === "claimed") {
    if (payment.enrollmentId) {
      const enrollment = await Enrollment.findById(payment.enrollmentId);
      if (enrollment) return { payment, enrollment };
    }
    return { payment, claimToken: payment.claimToken };
  }

  const updatedPayment = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $ne: "captured" } },
    {
      cfPaymentId: paymentId,
      paymentId,
      razorpayPaymentId: paymentId,
      status: "captured",
      paymentMethod,
      capturedAt: new Date(),
      verifiedAt: new Date(),
    },
    { new: true }
  );

  if (!updatedPayment) {
    const reFetched = await Payment.findById(payment._id);
    if (reFetched.enrollmentId) {
      const enrollment = await Enrollment.findById(reFetched.enrollmentId);
      return { payment: reFetched, enrollment };
    }
    return { payment: reFetched, claimToken: reFetched.claimToken };
  }

  if (updatedPayment.userId) {
    const user = await User.findById(updatedPayment.userId);
    if (!user) {
      throw new ApiError(404, "User account for payment not found");
    }

    const enrollment = await enrollmentService.purchaseAndEnroll(user, updatedPayment.courseId, {
      transactionId: paymentId,
      paymentId,
      paymentMethod: updatedPayment.paymentMethod,
      amount: updatedPayment.amount / 100,
    });

    updatedPayment.enrollmentId = enrollment._id;
    await updatedPayment.save();

    return { payment: updatedPayment, enrollment };
  }

  const claimToken = `CLAIM_${uuidv4()}`;
  updatedPayment.claimToken = claimToken;
  await updatedPayment.save();

  return { payment: updatedPayment, claimToken };
};

const verifyAndFulfill = async (user, payload = {}) => {
  const orderId = payload.orderId || payload.order_id || payload.razorpay_order_id;
  const paymentId =
    payload.paymentId ||
    payload.payment_id ||
    payload.razorpay_payment_id ||
    payload.cf_payment_id;

  if (!orderId) {
    throw new ApiError(400, "Missing required order ID for payment verification");
  }

  const payment = await Payment.findOne({
    $or: [{ orderId }, { razorpayOrderId: orderId }],
  });
  if (!payment) {
    throw new ApiError(404, "Invalid order ID. Payment record not found.");
  }

  if (payload.courseId && payment.courseId.toString() !== payload.courseId.toString()) {
    throw new ApiError(400, "Course ID mismatch for this order");
  }

  if (user && payment.userId && payment.userId.toString() !== user._id.toString()) {
    throw new ApiError(403, "Payment order does not belong to the authenticated user");
  }

  if (payment.status === "captured" || payment.status === "claimed") {
    return fulfillSuccessfulPayment(
      orderId,
      payment.cfPaymentId || payment.paymentId || paymentId,
      payment.paymentMethod || "Cashfree Checkout"
    );
  }

  const expectedAmountRupees = payment.amount / 100;
  const cfVerify = await cashfreeService.verifyPayment(
    orderId,
    expectedAmountRupees,
    payment.currency || "INR"
  );
  if (!cfVerify || !cfVerify.isPaid) {
    if (cfVerify?.isTerminalFailure) {
      payment.status = "failed";
      await payment.save();
    }
    throw new ApiError(
      400,
      `Cashfree payment is not successful. Current status: ${cfVerify?.orderStatus || "unknown"}`
    );
  }

  const effectivePaymentId = cfVerify.paymentId || paymentId || `cf_pay_${Date.now()}`;
  payment.cfPaymentId = effectivePaymentId;
  payment.paymentId = effectivePaymentId;
  payment.razorpayPaymentId = effectivePaymentId;
  await payment.save();

  return fulfillSuccessfulPayment(
    orderId,
    effectivePaymentId,
    cfVerify.paymentMethod || "Cashfree Checkout"
  );
};

const fulfillOrderByTypeFromWebhook = async (orderId, paymentId, paymentData = {}) => {
  const EventRegistration = require("../event/eventRegistration.model");
  const eventRegistration = await EventRegistration.findOne({ orderId });
  if (eventRegistration) {
    const eventService = require("../event/event.service");
    await eventService.verifyAndFulfillRegistration({
      orderId,
      paymentId: paymentId || "CF_WEBHOOK_FULFILLED",
      registrationId: eventRegistration._id,
    });
    return;
  }

  const Boost = require("../boost/boost.model");
  const boost = await Boost.findOne({ $or: [{ orderId }, { razorpayOrderId: orderId }] });
  if (boost) {
    const boostService = require("../boost/boost.service");
    await boostService.verifyPayment({
      boostId: boost._id,
      orderId,
      paymentId,
    });
    return;
  }

  const Subscription = require("../subscription/subscription.model");
  const sub = await Subscription.findOne({ $or: [{ orderId }, { razorpayOrderId: orderId }] });
  if (sub) {
    const subscriptionService = require("../subscription/subscription.service");
    await subscriptionService.verifyPayment({
      subscriptionId: sub._id,
      orderId,
      paymentId,
    });
    return;
  }

  const Investment = require("../investment/investment.model");
  const inv = await Investment.findOne({ $or: [{ orderId }, { razorpayOrderId: orderId }] });
  if (inv) {
    const investmentService = require("../investment/investment.service");
    await investmentService.verifyPayment({
      investmentId: inv._id,
      orderId,
      paymentId,
    });
    return;
  }

  const coursePayment = await Payment.findOne({
    $or: [{ orderId }, { razorpayOrderId: orderId }],
  });
  if (!coursePayment) {
    console.warn(`[Cashfree Webhook] Ignoring unknown orderId: ${orderId}`);
    return;
  }

  const hookAmount = Number(paymentData.payment_amount);
  const expectedRupees = coursePayment.amount / 100;
  if (Number.isFinite(hookAmount) && hookAmount + 0.01 < expectedRupees) {
    throw new ApiError(400, "Webhook payment amount is less than expected order amount");
  }

  await fulfillSuccessfulPayment(
    orderId,
    paymentId || `cf_hook_${Date.now()}`,
    paymentData.payment_group || "Cashfree Webhook"
  );
};

const failOrderByTypeFromWebhook = async (orderId) => {
  const EventRegistration = require("../event/eventRegistration.model");
  const Boost = require("../boost/boost.model");
  const Subscription = require("../subscription/subscription.model");
  const Investment = require("../investment/investment.model");

  await Promise.all([
    EventRegistration.updateOne(
      { orderId, paymentStatus: { $ne: "paid" } },
      { paymentStatus: "failed", registrationStatus: "cancelled" }
    ),
    Payment.updateOne(
      { $or: [{ orderId }, { razorpayOrderId: orderId }], status: { $nin: ["captured", "claimed"] } },
      { status: "failed" }
    ),
    Boost.updateOne(
      { $or: [{ orderId }, { razorpayOrderId: orderId }], status: { $ne: "active" } },
      { status: "failed" }
    ),
    Subscription.updateOne(
      { $or: [{ orderId }, { razorpayOrderId: orderId }], status: { $ne: "active" } },
      { status: "failed" }
    ),
    Investment.updateOne(
      { $or: [{ orderId }, { razorpayOrderId: orderId }], status: { $ne: "paid" } },
      { status: "failed" }
    ),
  ]);
};

const handleWebhook = async (rawBody, signatureHeader, timestampHeader) => {
  if (!signatureHeader || !timestampHeader) {
    throw new ApiError(400, "Missing Cashfree webhook signature or timestamp");
  }

  const isSigValid = cashfreeService.verifyWebhookSignature(
    rawBody,
    signatureHeader,
    timestampHeader
  );
  if (!isSigValid) {
    throw new ApiError(400, "Invalid Cashfree Webhook signature");
  }

  let payload;
  try {
    payload =
      typeof rawBody === "string" || Buffer.isBuffer(rawBody)
        ? JSON.parse(rawBody.toString("utf8"))
        : rawBody;
  } catch {
    throw new ApiError(400, "Malformed webhook JSON payload");
  }

  const eventType = payload.type || payload.event || "UNKNOWN";
  const orderData = payload.data?.order || payload.payload?.payment?.entity || {};
  const paymentData = payload.data?.payment || payload.payload?.payment?.entity || {};
  const orderId = String(orderData.order_id || orderData.id || "").trim();
  const paymentId = String(
    paymentData.cf_payment_id || paymentData.payment_id || paymentData.id || ""
  ).trim();

  const eventId = String(
    payload.event_id ||
      payload.id ||
      (orderId
        ? `${eventType}:${orderId}:${paymentId || payload.event_time || ""}`
        : `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
  );

  const existingEvent = await PaymentWebhookEvent.findOne({ eventId });
  if (existingEvent) {
    return { ok: true, duplicate: true, message: "Webhook event already processed" };
  }

  try {
    await PaymentWebhookEvent.create({
      eventId,
      eventType,
      orderId,
      cfPaymentId: paymentId,
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      processedAt: new Date(),
    });
  } catch (err) {
    if (err.code === 11000) {
      return { ok: true, duplicate: true, message: "Webhook event already processed" };
    }
    throw err;
  }

  const paymentStatus = String(paymentData.payment_status || "").toUpperCase();
  const isSuccess =
    eventType === "PAYMENT_SUCCESS_WEBHOOK" ||
    eventType === "payment.captured" ||
    eventType === "order.paid" ||
    paymentStatus === "SUCCESS";

  const isFailed =
    eventType === "PAYMENT_FAILED_WEBHOOK" ||
    eventType === "PAYMENT_USER_DROPPED_WEBHOOK" ||
    eventType === "payment.failed" ||
    paymentStatus === "FAILED";

  if (isSuccess && orderId) {
    await fulfillOrderByTypeFromWebhook(orderId, paymentId, paymentData);
  } else if (isFailed && orderId) {
    await failOrderByTypeFromWebhook(orderId);
  }

  return { ok: true, eventType };
};

const claimPurchase = async (user, claimToken) => {
  if (!user || !user._id) {
    throw new ApiError(401, "Authentication required to claim purchase");
  }

  if (user.role === "admin") {
    throw new ApiError(403, "Admins cannot claim student course purchases");
  }

  if (!claimToken) {
    throw new ApiError(400, "Claim token is required");
  }

  const payment = await Payment.findOne({ claimToken });
  if (!payment) {
    throw new ApiError(404, "Invalid or expired purchase claim token");
  }

  if (payment.claimedBy) {
    throw new ApiError(400, "This purchase has already been claimed by an account");
  }

  if (payment.status !== "captured") {
    throw new ApiError(400, "Purchase payment was not captured or verified");
  }

  const enrollment = await enrollmentService.purchaseAndEnroll(user, payment.courseId, {
    transactionId: payment.cfPaymentId || payment.paymentId || payment.orderId,
    paymentId: payment.cfPaymentId || payment.paymentId || payment.orderId,
    paymentMethod: payment.paymentMethod || "Cashfree Verified Purchase",
    amount: payment.amount / 100,
  });

  payment.claimedBy = user._id;
  payment.claimedAt = new Date();
  payment.enrollmentId = enrollment._id;
  payment.status = "claimed";
  await payment.save();

  return enrollment;
};

module.exports = {
  createCourseOrder,
  guestCreateCourseOrder,
  fulfillSuccessfulPayment,
  verifyAndFulfill,
  handleWebhook,
  claimPurchase,
};
