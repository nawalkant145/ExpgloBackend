const express = require("express");
const router = express.Router();
const c = require("./video.controller");
const ApiError = require("../../utils/ApiError");
const { authenticate, optionalAuthenticate } = require("../../middlewares/auth.middleware");
const {
  authorize,
  requireVerificationLevel,
} = require("../../middlewares/role.middleware");
const { uploadVideo } = require("../../middlewares/upload.middleware");

const { requireFounderVerified } = require("../../middlewares/verification.middleware");




router.get("/user/:userId", optionalAuthenticate, c.userPitches);


router.post(
  "/upload",
  authenticate,
  authorize("founder"),
  requireFounderVerified,
  uploadVideo.single("video"),
  c.upload,
);

router.get("/upload", (req, res, next) => {
  next(new ApiError(405, "Use POST /api/v1/video/upload to upload pitch videos"));
});


router.get("/my-pitches", authenticate, authorize("founder"), c.myPitches);
router.get("/feed", authenticate, c.feed);
router.get("/saved", authenticate, c.savedPitches);
router.get("/trending", authenticate, c.trending);
router.get("/search", authenticate, c.search);




router.get("/:id", optionalAuthenticate, c.getOne);
router.get("/:id/likes", optionalAuthenticate, c.getLikes);
router.get("/:id/likers", optionalAuthenticate, c.getLikes);
router.post("/:id/view", optionalAuthenticate, c.logView);


router.put("/:id", authenticate, authorize("founder"), c.update);
router.delete("/:id", authenticate, authorize("founder"), c.remove);
router.get("/:id/analytics", authenticate, authorize("founder"), c.analytics);
router.post("/:id/renew", authenticate, authorize("founder"), c.renew);
router.post("/:id/pause-toggle", authenticate, authorize("founder"), c.togglePause);
router.post("/:id/like", authenticate, c.like);
router.post("/:id/save", authenticate, c.save);
router.post("/:id/not-interested", authenticate, c.notInterested);

module.exports = router;
