const asyncHandler = require("../../utils/asyncHandler");
const ApiResponse = require("../../utils/ApiResponse");
const commentService = require("./comment.service");
const notif = require("../notification/notification.service");
const Video = require("../video/video.model");
const Post = require("../post/post.model");

const create = asyncHandler(async (req, res) => {
  const comment = await commentService.create(req.user._id, req.body);
                                                                            
  try {
    const Comment = require("./comment.model");
    const parentId = req.body.parentId || comment.parentId;
    let parentComment = null;
    if (parentId) {
      parentComment = await Comment.findById(parentId);
    }

    const videoIdStr = (
      comment.videoId ||
      parentComment?.videoId ||
      req.body.videoId ||
      ""
    ).toString();
    const postIdStr = (
      comment.postId ||
      parentComment?.postId ||
      req.body.postId ||
      ""
    ).toString();

    // 1. Notify Parent Comment Author (if reply and not self-reply)
    if (parentId && parentComment) {
      if (parentComment.userId.toString() !== req.user._id.toString()) {
        notif
          .send(parentComment.userId, {
            type: "comment",
            title: `${req.user.name} replied to your comment`,
            body: req.body.text.slice(0, 100),
            data: {
              videoId: videoIdStr || null,
              postId: postIdStr || null,
              commentId: comment._id.toString(),
              parentId: parentId.toString(),
            },
          })
          .catch(() => {});
      }
    }

    // 2. Notify Pitch Owner (if not commenter and not already notified as parent author)
    if (videoIdStr) {
      const video = await Video.findById(videoIdStr);
      if (
        video &&
        video.founderId.toString() !== req.user._id.toString() &&
        (!parentComment || parentComment.userId.toString() !== video.founderId.toString())
      ) {
        notif
          .send(video.founderId, {
            type: "comment",
            title: parentId
              ? `${req.user.name} replied to a comment on your pitch`
              : `${req.user.name} commented on your pitch`,
            body: req.body.text.slice(0, 100),
            data: {
              videoId: videoIdStr,
              commentId: comment._id.toString(),
              parentId: parentId ? parentId.toString() : null,
            },
          })
          .catch(() => {});
      }
    } else if (postIdStr) {
      // 3. Notify Post Author (if not commenter and not already notified as parent author)
      const post = await Post.findById(postIdStr);
      if (
        post &&
        post.authorId.toString() !== req.user._id.toString() &&
        (!parentComment || parentComment.userId.toString() !== post.authorId.toString())
      ) {
        notif
          .send(post.authorId, {
            type: "comment",
            title: parentId
              ? `${req.user.name} replied to a comment on your post`
              : `${req.user.name} commented on your post`,
            body: req.body.text.slice(0, 100),
            data: {
              postId: postIdStr,
              commentId: comment._id.toString(),
              parentId: parentId ? parentId.toString() : null,
            },
          })
          .catch(() => {});
      }
    }
  } catch (err) {
    console.error("Failed to send comment notification:", err);
  }
  res.status(201).json(new ApiResponse(201, { comment }, "Comment posted"));
});

const list = asyncHandler(async (req, res) => {
  const result = await commentService.list(
    { videoId: req.params.videoId },
    {
      cursor: req.query.cursor,
      limit: req.query.limit,
      parentId: req.query.parentId || null,
      viewerId: req.user?._id,
    },
  );
  res.json(new ApiResponse(200, result, "Comments"));
});

const listByPost = asyncHandler(async (req, res) => {
  const result = await commentService.list(
    { postId: req.params.postId },
    {
      cursor: req.query.cursor,
      limit: req.query.limit,
      parentId: req.query.parentId || null,
      viewerId: req.user?._id,
    },
  );
  res.json(new ApiResponse(200, result, "Comments"));
});

const update = asyncHandler(async (req, res) => {
  const c = await commentService.update(
    req.params.id,
    req.user._id,
    req.body.text,
  );
  res.json(new ApiResponse(200, { comment: c }, "Comment updated"));
});

const remove = asyncHandler(async (req, res) => {
  const result = await commentService.remove(req.params.id, req.user._id);
  res.json(new ApiResponse(200, result, "Comment deleted"));
});

const like = asyncHandler(async (req, res) => {
  const result = await commentService.like(req.params.id, req.user._id);
  res.json(new ApiResponse(200, result, "Like toggled"));
});

module.exports = { create, list, listByPost, update, remove, like };
