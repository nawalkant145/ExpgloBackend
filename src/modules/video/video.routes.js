const express = require("express");
const router = express.Router();
const c = require("./video.controller");
const ApiError = require("../../utils/ApiError");
const { authenticate } = require("../../middlewares/auth.middleware");
const {
  authorize,
  requireVerificationLevel,
} = require("../../middlewares/role.middleware");
const { uploadVideo } = require("../../middlewares/upload.middleware");

router.use(authenticate);

const { requireFounderVerified } = require("../../middlewares/verification.middleware");

// ==================== STATIC ROUTES (Must come before any /:id routes) ====================

// Upload pitch video (POST)
router.post(
  "/upload",
  authorize("founder"),
  requireFounderVerified,
  uploadVideo.single("video"),
  c.upload,
);
// Explicit GET fallback for /upload to prevent falling through to /:id
router.get("/upload", (req, res, next) => {
  next(new ApiError(405, "Use POST /api/v1/video/upload to upload pitch videos"));
});

// Static GET routes
router.get("/my-pitches", authorize("founder"), c.myPitches);
router.get("/feed", c.feed);
router.get("/saved", c.savedPitches);
router.get("/trending", c.trending);
router.get("/search", c.search);
router.get("/user/:userId", c.userPitches);

// ==================== PARAMETERIZED /:id ROUTES ====================

router.get("/:id", c.getOne);
router.put("/:id", authorize("founder"), c.update);
router.delete("/:id", authorize("founder"), c.remove);
router.get("/:id/analytics", authorize("founder"), c.analytics);
router.post("/:id/renew", authorize("founder"), c.renew);
router.post("/:id/pause-toggle", authorize("founder"), c.togglePause);
router.post("/:id/like", c.like);
router.post("/:id/save", c.save);
router.post("/:id/not-interested", c.notInterested);
router.post("/:id/view", c.logView);

module.exports = router;
