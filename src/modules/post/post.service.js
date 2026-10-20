const mongoose = require("mongoose");
const Post = require("./post.model");
const User = require("../user/user.model");
const ApiError = require("../../utils/ApiError");
const { uploadImageToS3, safeDeleteManyFromS3 } = require("../../utils/s3Upload");
const { cleanText } = require("../../utils/profanityFilter");
const settingsService = require("../settings/settings.service");
const {
  toObjectId,
  enrichPost,
  enrichPosts,
} = require("../../utils/engagement");

const MAX_POSTS_PER_DAY = 10;
const MAX_IMAGES = 10;

const createPost = async (userId, files, body, userRole) => {
  const settings = await settingsService.getSettings().catch(() => ({}));
  if (settings.postsEnabled === false) {
    throw new ApiError(403, "Posting is temporarily disabled by admin");
  }
  const dailyLimit = settings.maxPostsPerDay || MAX_POSTS_PER_DAY;

                      
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const count = await Post.countDocuments({
    authorId: userId,
    createdAt: { $gte: today },
  });
  if (count >= dailyLimit) {
    throw new ApiError(429, `Daily post limit reached (${dailyLimit}/day)`);
  }

  const {
    caption,
    link,
    hashtags,
    type,
    investmentCapacity,
    targetSectors,
    targetStages,
    validityDays,
  } = body;

                                                                                             
  const hasBodyImages =
    (Array.isArray(body.images) && body.images.length > 0) ||
    (Array.isArray(body.imageKeys) && body.imageKeys.length > 0) ||
    (typeof body.images === "string" && body.images.trim().length > 0) ||
    (typeof body.imageKeys === "string" && body.imageKeys.trim().length > 0);

  if (userRole === "investor") {
    const postType = type || (files?.length > 0 || hasBodyImages ? "images" : "text");
    if (postType === "text") {
      if (!caption || !caption.trim()) {
        throw new ApiError(400, "Thought section requires text content");
      }
      if (files?.length > 0 || hasBodyImages) {
        throw new ApiError(400, "Thought section cannot include images");
      }
    } else if (postType === "images") {
      if ((!files || files.length === 0) && !hasBodyImages) {
        throw new ApiError(400, "Images section requires at least one image file");
      }
    } else if (postType === "investment_intent" || postType === "intent") {
      if (!investmentCapacity) {
        throw new ApiError(400, "Investment capacity is required");
      }
      const sectors = typeof targetSectors === "string" ? targetSectors.split(",") : targetSectors;
      if (!sectors || sectors.length === 0) {
        throw new ApiError(400, "At least one target sector is required");
      }
      const stages = typeof targetStages === "string" ? targetStages.split(",") : targetStages;
      if (!stages || stages.length === 0) {
        throw new ApiError(400, "At least one target stage is required");
      }

      // Deactivate / replace previous active investment intent for this investor
      await Post.updateMany(
        { authorId: userId, type: { $in: ["investment_intent", "intent"] }, isDeleted: false },
        { $set: { isDeleted: true } }
      );
    } else {
      throw new ApiError(
        400,
        "Investor post card only supports images section, thought section, and investment intent",
      );
    }
  }

  if (type === "text" && (files?.length > 0 || hasBodyImages)) {
    throw new ApiError(400, "Text posts cannot include images");
  }

  let imageUrls = [];
  let imageKeys = [];
  if (files?.length > 0) {
    if (files.length > MAX_IMAGES) {
      throw new ApiError(400, `Max ${MAX_IMAGES} images allowed`);
    }
    const uploads = await Promise.all(
      files.map((f) =>
        uploadImageToS3(f.path, `posts/images/${userId}`, {
          maxWidth: 1080,
          maxHeight: 1080,
          quality: 80,
        }),
      ),
    );
    imageUrls = uploads.map((u) => u.url);
    imageKeys = uploads.map((u) => u.key);
  } else if (hasBodyImages) {
    const rawImages = body.images || body.imageKeys;
    const imgArray = Array.isArray(rawImages) ? rawImages : [rawImages];
    if (imgArray.length > MAX_IMAGES) {
      throw new ApiError(400, `Max ${MAX_IMAGES} images allowed`);
    }
    const bucket = process.env.AWS_S3_BUCKET || "expglofund-storage";
    const region = process.env.AWS_REGION || "ap-south-1";

    for (const img of imgArray) {
      if (typeof img === "string" && img.trim()) {
        const clean = img.trim();
        if (clean.startsWith("http://") || clean.startsWith("https://")) {
          imageUrls.push(clean);
          const keyMatch = clean.match(/amazonaws\.com\/(.+)$/);
          imageKeys.push(keyMatch ? keyMatch[1] : clean);
        } else {
          imageKeys.push(clean);
          imageUrls.push(`https://${bucket}.s3.${region}.amazonaws.com/${clean}`);
        }
      }
    }
  }

  const sectorsArray = targetSectors
    ? (typeof targetSectors === "string" ? targetSectors.split(",") : targetSectors)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const stagesArray = targetStages
    ? (typeof targetStages === "string" ? targetStages.split(",") : targetStages)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const validDaysNum = Number(validityDays) || 30;
  const validUntilDate = new Date(Date.now() + validDaysNum * 24 * 60 * 60 * 1000);

  const rawCaption = typeof caption === "string" ? caption : "";
  const normalizedCaption = rawCaption.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  if (normalizedCaption.length > 2200) {
    throw new ApiError(400, "Caption cannot exceed 2200 characters");
  }

  const processedCaption =
    settings.profanityFilterEnabled !== false
      ? cleanText(normalizedCaption, settings.customBannedWords || [])
      : normalizedCaption;

  const post = await Post.create({
    authorId: userId,
    type: type || (imageUrls.length > 0 ? "images" : "text"),
    images: imageUrls,
    imageKeys,
    caption: processedCaption.slice(0, 2200),
    link: link || "",
    hashtags: hashtags
      ? (typeof hashtags === "string" ? hashtags.split(",") : hashtags).map(
          (h) => h.trim().replace(/^#/, ""),
        )
      : [],
    investmentCapacity: investmentCapacity || "",
    targetSectors: sectorsArray,
    targetStages: stagesArray,
    validityDays: validDaysNum,
    validUntil: validUntilDate,
  });

                                                           
  try {
    const moderation = require("../moderation/moderation.service");
    moderation
      .flagIfNeeded({
        contentType: "post",
        contentId: post._id,
        authorId: userId,
        text: caption || "",
        extraWords: settings.customBannedWords || [],
      })
      .catch(() => {});
  } catch {}

  try {
    const { invalidateFeedCache } = require("../video/video.service");
    await invalidateFeedCache();
  } catch (e) {
    console.warn("⚠️ Feed cache invalidate failed on post create:", e.message);
  }

  return post.toObject();
};

                                                                         

const getFeed = async (userId, { cursor, limit = 20 }) => {
  const activeUsers = await User.find({ isActive: true }).distinct("_id");
  const query = { isDeleted: false, authorId: { $in: activeUsers } };
  if (cursor) query._id = { $lt: cursor };

  const posts = await Post.find(query)
    .sort({ createdAt: -1 })
    .limit(Number(limit))
    .populate("authorId", "name username avatar role companyName isVerified")
    .lean();

  const validPosts = posts.filter(
    (p) => p.authorId && p.authorId._id && p.authorId.name,
  );
  const enriched = enrichPosts(validPosts, userId);

  return {
    posts: enriched,
    nextCursor: posts.length > 0 ? posts[posts.length - 1]._id : null,
    hasMore: posts.length === Number(limit),
  };
};

const getMyPosts = async (userId) => {
  const posts = await Post.find({ authorId: userId, isDeleted: false })
    .sort({ createdAt: -1 })
    .populate("authorId", "name username avatar role companyName isVerified")
    .lean();
  return enrichPosts(posts, userId);
};

const getPostById = async (postId, userId) => {
  if (!postId || !mongoose.Types.ObjectId.isValid(postId)) {
    throw new ApiError(404, "Post not found");
  }
  const post = await Post.findById(postId)
    .populate("authorId", "name username avatar role companyName isVerified")
    .lean();
  if (!post || post.isDeleted) throw new ApiError(404, "Post not found");
  return enrichPost(post, userId);
};

const deletePost = async (postId, userId) => {
  const post = await Post.findById(postId);
  if (!post) throw new ApiError(404, "Post not found");
  if (post.authorId.toString() !== userId.toString()) {
    throw new ApiError(403, "Not your post");
  }
  post.isDeleted = true;
  await post.save();
};

const updatePost = async (postId, userId, body) => {
  const post = await Post.findById(postId);
  if (!post) throw new ApiError(404, "Post not found");
  if (post.authorId.toString() !== userId.toString()) {
    throw new ApiError(403, "Not your post");
  }
  if (body.caption !== undefined) {
    const rawCap = typeof body.caption === "string" ? body.caption : "";
    const normCap = rawCap.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (normCap.length > 2200) {
      throw new ApiError(400, "Caption cannot exceed 2200 characters");
    }
    post.caption = normCap.slice(0, 2200);
  }
  if (body.link !== undefined) post.link = body.link;
  if (body.hashtags !== undefined) {
    post.hashtags = (
      typeof body.hashtags === "string"
        ? body.hashtags.split(",")
        : body.hashtags
    ).map((h) => h.trim().replace(/^#/, ""));
  }
  await post.save();
                                                                         
  const fresh = await Post.findById(post._id)
    .populate("authorId", "name username avatar role companyName isVerified")
    .lean();
  return enrichPost(fresh, userId);
};

const likePost = async (postId, userId) => {
  const post = await Post.findById(postId);
  if (!post) throw new ApiError(404, "Post not found");

  const uid = toObjectId(userId);
  const uidStr = userId.toString();

  const liked = (post.likes || []).some(
    (id) => id && id.toString() === uidStr,
  );

  let updatedPost;
  if (liked) {
    updatedPost = await Post.findByIdAndUpdate(
      postId,
      { $pull: { likes: { $in: [uid, uidStr] } } },
      { new: true },
    );
  } else {
    updatedPost = await Post.findByIdAndUpdate(
      postId,
      { $addToSet: { likes: uid } },
      { new: true },
    );
  }

                                                                         
  if (!liked && post.authorId && post.authorId.toString() !== uidStr) {
    try {
      const notif = require("../notification/notification.service");
      const User = require("../user/user.model");
      const liker = await User.findById(userId).select("name");
      await notif.send(post.authorId, {
        type: "like",
        title: `${liker?.name || "Someone"} liked your post`,
        body: post.caption ? post.caption.slice(0, 80) : "Your post",
        data: { postId: post._id.toString(), likerId: uidStr },
      });
    } catch (e) {
      console.error("Failed to send post like notification:", e);
    }
  }

  const total = (updatedPost.likes || []).length;
  const result = {
    liked: !liked,
    likeCount: total,
    count: total,
    totalLikes: total,
  };

                                                                   
  try {
    const { getIO } = require("../../socket");
    const io = getIO();
    if (io) {
      io.emit("post:engagement", {
        postId: postId.toString(),
        liked: !liked,
        likeCount: total,
        count: total,
        totalLikes: total,
      });
    }
  } catch {}

  return result;
};

const savePost = async (postId, userId) => {
  const post = await Post.findById(postId);
  if (!post) throw new ApiError(404, "Post not found");

  const uid = toObjectId(userId);
  const uidStr = userId.toString();

  const saved = (post.saves || []).some(
    (id) => id && id.toString() === uidStr,
  );

  let updatedPost;
  if (saved) {
    updatedPost = await Post.findByIdAndUpdate(
      postId,
      { $pull: { saves: { $in: [uid, uidStr] } } },
      { new: true },
    );
  } else {
    updatedPost = await Post.findByIdAndUpdate(
      postId,
      { $addToSet: { saves: uid } },
      { new: true },
    );
  }

                                                                         
  if (!saved && post.authorId && post.authorId.toString() !== uidStr) {
    try {
      const notif = require("../notification/notification.service");
      const User = require("../user/user.model");
      const saver = await User.findById(userId).select("name");
      await notif.send(post.authorId, {
        type: "save",
        title: `${saver?.name || "Someone"} saved your post`,
        body: post.caption ? post.caption.slice(0, 80) : "Your post",
        data: { postId: post._id.toString(), saverId: uidStr },
      });
    } catch (e) {
      console.error("Failed to send post save notification:", e);
    }
  }

  const total = (updatedPost.saves || []).length;
  const result = {
    saved: !saved,
    saveCount: total,
    count: total,
    totalSaves: total,
  };

                                                                   
  try {
    const { getIO } = require("../../socket");
    const io = getIO();
    if (io) {
      io.emit("post:engagement", {
        postId: postId.toString(),
        saved: !saved,
        saveCount: total,
        count: total,
        totalSaves: total,
      });
    }
  } catch {}

  return result;
};

const getSavedPosts = async (userId) => {
                                                                       
  const uid = toObjectId(userId);

  const posts = await Post.find({ saves: uid, isDeleted: false })
    .sort({ createdAt: -1 })
    .populate("authorId", "name username avatar role companyName isVerified")
    .lean();

  const enriched = enrichPosts(posts, userId);
                                                          
  return enriched.map((p) => ({ ...p, isSaved: true }));
};

const getUserPosts = async (userIdOrUsername, { cursor, limit = 20, viewerId }) => {
  const userService = require("../user/user.service");
  const targetId =
    (await userService.resolveUserId(userIdOrUsername)) || userIdOrUsername;
  const query = { authorId: targetId, isDeleted: false };
  if (cursor) query._id = { $lt: cursor };
  const posts = await Post.find(query)
    .sort({ createdAt: -1 })
    .limit(Number(limit))
    .populate("authorId", "name username avatar role companyName isVerified")
    .lean();
  return enrichPosts(posts, viewerId);
};

const getPostLikes = async (postId, { page, limit = 50, cursor } = {}) => {
  const post = await Post.findById(postId)
    .select("likes")
    .populate({
      path: "likes",
      match: { isActive: true, isBanned: false },
      select: "name username avatar role companyName isVerified bio industry fundingStage investorType headline",
    })
    .lean();

  if (!post || post.isDeleted) {
    throw new ApiError(404, "Post not found");
  }

  const rawUsers = (post.likes || []).filter(
    (u) => u && typeof u === "object" && u._id,
  );

  const total = rawUsers.length;
  const numLimit = Math.min(Number(limit) || 50, 100);
  let paginated = rawUsers;
  if (page) {
    const numPage = Math.max(1, Number(page) || 1);
    paginated = rawUsers.slice((numPage - 1) * numLimit, numPage * numLimit);
  } else if (cursor) {
    const idx = rawUsers.findIndex((u) => u._id.toString() === cursor.toString());
    if (idx !== -1) {
      paginated = rawUsers.slice(idx + 1, idx + 1 + numLimit);
    } else {
      paginated = rawUsers.slice(0, numLimit);
    }
  }

  return {
    users: paginated,
    likers: paginated,
    likes: paginated,
    list: paginated,
    total,
    totalLikes: total,
    count: paginated.length,
  };
};

module.exports = {
  createPost,
  getFeed,
  getMyPosts,
  getPostById,
  deletePost,
  updatePost,
  likePost,
  savePost,
  getSavedPosts,
  getUserPosts,
  getPostLikes,
};
