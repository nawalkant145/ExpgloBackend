const express = require("express");
const router = express.Router();
const c = require("./user.controller");
const { authenticate, optionalAuthenticate } = require("../../middlewares/auth.middleware");
const {
  uploadImage,
  uploadDocument,
} = require("../../middlewares/upload.middleware");

// Public / shared profile routes
router.get("/public/:userId", optionalAuthenticate, c.getPublicProfile);
router.get("/followers/:userId?", optionalAuthenticate, c.getFollowers);
router.get("/following/:userId?", optionalAuthenticate, c.getFollowingList);
router.get("/following-check/:userId", optionalAuthenticate, c.checkFollowing);

// Authenticated user actions
router.use(authenticate);

router.get("/profile", c.getProfile);
router.put("/profile", c.updateProfile);
router.post("/avatar", uploadImage.single("avatar"), c.uploadAvatar);
router.post(
  "/pitch-deck",
  uploadDocument.single("pitchDeck"),
  c.uploadPitchDeck,
);
router.post(
  "/documents",
  uploadDocument.fields([
    { name: "panCard", maxCount: 1 },
    { name: "aadhar", maxCount: 1 },
    { name: "businessReg", maxCount: 1 },
  ]),
  c.submitDocuments,
);
router.get("/verification-status", c.getVerificationStatus);
router.get("/profile-completion", c.getProfileCompletion);
router.put("/fcm-token", c.updateFcmToken);

router.get("/search", c.search);
router.get("/profile-viewers", c.getProfileViewers);
router.get("/recommended-startups", c.getRecommendedStartups);
router.get("/recommended", c.getRecommendedStartups);

router.post("/block/:userId", c.blockUser);
router.delete("/block/:userId", c.unblockUser);
router.delete("/account", c.deleteAccount);

// Follow toggle requires authentication
router.post("/follow/:userId", c.followUser);

module.exports = router;
