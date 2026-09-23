const asyncHandler = require("../../utils/asyncHandler");
const ApiError = require("../../utils/ApiError");
const ApiResponse = require("../../utils/ApiResponse");
const NewsletterSubscriber = require("./newsletter.model");

/**
 * @desc Subscribe to EXPGLO FUND newsletter
 * @route POST /api/v1/newsletter/subscribe
 * @access Public
 */
const subscribeNewsletter = asyncHandler(async (req, res) => {
  const { email, source } = req.body;

  if (!email) {
    throw new ApiError(400, "Email address is required");
  }

  const cleanEmail = email.trim().toLowerCase();

  // Check if subscriber already exists
  let subscriber = await NewsletterSubscriber.findOne({ email: cleanEmail });

  if (subscriber) {
    if (subscriber.status === "active") {
      return res.status(200).json(
        new ApiResponse(200, { email: subscriber.email }, "You are already subscribed to the EXPGLO newsletter.")
      );
    }
    // Re-activate if previously unsubscribed
    subscriber.status = "active";
    subscriber.subscribedAt = new Date();
    await subscriber.save();

    return res.status(200).json(
      new ApiResponse(200, { email: subscriber.email }, "Welcome back! Your subscription has been reactivated.")
    );
  }

  subscriber = await NewsletterSubscriber.create({
    email: cleanEmail,
    source: source || "website_footer",
  });

  return res.status(201).json(
    new ApiResponse(201, { email: subscriber.email }, "Successfully subscribed to EXPGLO FUND updates.")
  );
});

module.exports = {
  subscribeNewsletter,
};
