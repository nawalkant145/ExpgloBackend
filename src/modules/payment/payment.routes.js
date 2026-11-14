const express = require("express");
const router = express.Router();
const paymentController = require("./payment.controller");
const { authenticate, optionalAuthenticate } = require("../../middlewares/auth.middleware");
const { authorize } = require("../../middlewares/role.middleware");

// Authenticated user checkout order
router.post(
  "/create-order",
  authenticate,
  authorize("founder", "investor"),
  paymentController.createCourseOrder
);

// Guest checkout order
router.post(
  "/guest/create-order",
  paymentController.guestCreateCourseOrder
);

// Verify payment
router.post(
  "/verify",
  optionalAuthenticate,
  paymentController.verifyPayment
);

// Cashfree Webhook endpoint (with legacy razorpay alias)
router.post(
  "/webhook/cashfree",
  paymentController.cashfreeWebhook
);

router.post(
  "/webhook/razorpay",
  paymentController.razorpayWebhook
);

// Claim guest purchase
router.post(
  "/claim",
  authenticate,
  paymentController.claimPurchase
);

module.exports = router;
