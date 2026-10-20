const express = require("express");
const router = express.Router();
const c = require("./comment.controller");
const { authenticate, optionalAuthenticate } = require("../../middlewares/auth.middleware");

router.post("/", authenticate, c.create);
router.get("/video/:videoId", optionalAuthenticate, c.list);
router.get("/post/:postId", optionalAuthenticate, c.listByPost);
router.put("/:id", authenticate, c.update);
router.delete("/:id", authenticate, c.remove);
router.post("/:id/like", authenticate, c.like);

module.exports = router;
