const express = require("express");
const router = express.Router();
const c = require("./post.controller");
const { authenticate, optionalAuthenticate } = require("../../middlewares/auth.middleware");
const { authorize } = require("../../middlewares/role.middleware");
const { uploadImage } = require("../../middlewares/upload.middleware");

// Routes requiring authentication
router.post(
  "/",
  authenticate,
  authorize("founder", "investor"),
  uploadImage.array("images", 10),
  c.create,
);

router.post("/thoughts", authenticate, authorize("founder", "investor"), c.createThoughts);

router.get("/feed", authenticate, c.feed);
router.get("/my-posts", authenticate, authorize("founder", "investor"), c.myPosts);
router.get("/saved", authenticate, c.savedPosts);
router.get("/user/:userId", optionalAuthenticate, c.userPosts);

// Public / shared post routes (optionalAuthenticate populates req.user if logged in)
router.get("/:id", optionalAuthenticate, c.getOne);
router.get("/:id/likes", optionalAuthenticate, c.getLikes);
router.get("/:id/likers", optionalAuthenticate, c.getLikes);

// Authenticated interactions on post
router.put("/:id", authenticate, authorize("founder", "investor"), c.update);
router.delete("/:id", authenticate, authorize("founder", "investor"), c.remove);
router.post("/:id/like", authenticate, c.like);
router.post("/:id/save", authenticate, c.save);

module.exports = router;
