const asyncHandler = require("../../utils/asyncHandler");
const ApiResponse = require("../../utils/ApiResponse");
const subscriptionService = require("./subscription.service");

const mine = asyncHandler(async (req, res) => {
  const result = await subscriptionService.getMine(req.user._id);
  res.json(new ApiResponse(200, result, "Subscription"));
});

const createOrder = asyncHandler(async (req, res) => {
  const result = await subscriptionService.createOrder(req.user._id, {
    planId: req.body?.planId,
  });
  res.status(201).json(new ApiResponse(201, result, "Subscription order"));
});

const createAddonOrder = asyncHandler(async (req, res) => {
  const result = await subscriptionService.createAddonOrder(req.user._id, {
    addonId: req.body?.addonId,
  });
  res.status(201).json(new ApiResponse(201, result, "Addon order created"));
});

const verifyPayment = asyncHandler(async (req, res) => {
  const sub = await subscriptionService.verifyPayment({
    subscriptionId: req.params.id,
    orderId: req.body.orderId || req.body.order_id || req.body.razorpay_order_id,
    paymentId: req.body.paymentId || req.body.payment_id || req.body.cf_payment_id || req.body.razorpay_payment_id,
    razorpayOrderId: req.body.razorpay_order_id,
    razorpayPaymentId: req.body.razorpay_payment_id,
    razorpaySignature: req.body.razorpay_signature,
    ...req.body,
  });
  res.json(new ApiResponse(200, { subscription: sub }, "Subscription/Addon activated"));
});

const cancel = asyncHandler(async (req, res) => {
  const subscription = await subscriptionService.cancel(req.user._id);
  res.json(new ApiResponse(200, { subscription }, "Subscription cancelled"));
});

module.exports = { mine, createOrder, createAddonOrder, verifyPayment, cancel };
