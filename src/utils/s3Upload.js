const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const sharp = require("sharp");
const ffmpeg = require("fluent-ffmpeg");
const ffmpegPath = require("@ffmpeg-installer/ffmpeg").path;
const ffprobePath = require("@ffprobe-installer/ffprobe").path;
const ApiError = require("./ApiError");
const {
  uploadToS3,
  deleteFromS3,
  safeDeleteFromS3,
  safeDeleteManyFromS3,
  getPresignedUrl,
  s3UrlToKey,
  formatS3Url,
} = require("../config/aws");

ffmpeg.setFfmpegPath(ffmpegPath);
ffmpeg.setFfprobePath(ffprobePath);

const cleanupTempFile = (filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch (e) {
      console.warn("⚠️ [s3Upload] Failed to delete temp file:", filePath, e.message);
    }
  }
};

const probeVideo = (filePath) => {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) return reject(new ApiError(400, `Failed to probe video file: ${err.message}`));
      const videoStream = (metadata.streams || []).find((s) => s.codec_type === "video");
      const duration = Math.round(metadata.format?.duration || videoStream?.duration || 0);
      const width = videoStream?.width || 0;
      const height = videoStream?.height || 0;
      const format = metadata.format?.format_name || "mp4";
      const bytes = metadata.format?.size || 0;
      resolve({ duration, width, height, format, bytes });
    });
  });
};

const generateHlsAndThumbnail = async (filePath, outputDir) => {
  fs.mkdirSync(outputDir, { recursive: true });
  const hlsPlaylistPath = path.join(outputDir, "master.m3u8");
  const thumbnailPath = path.join(outputDir, "thumb.jpg");

  // 1. Generate HLS (.m3u8 + .ts segments)
  await new Promise((resolve, reject) => {
    ffmpeg(filePath)
      .outputOptions([
        "-preset ultrafast",
        "-g 48",
        "-sc_threshold 0",
        "-hls_time 6",
        "-hls_playlist_type vod",
        "-hls_segment_filename",
        path.join(outputDir, "segment_%03d.ts"),
      ])
      .output(hlsPlaylistPath)
      .on("end", resolve)
      .on("error", (err) => reject(new Error(`HLS generation failed: ${err.message}`)))
      .run();
  });

  // 2. Generate frame thumbnail at 1s timestamp
  await new Promise((resolve, reject) => {
    ffmpeg(filePath)
      .screenshots({
        timestamps: [1],
        filename: "thumb.jpg",
        folder: outputDir,
        size: "640x360",
      })
      .on("end", resolve)
      .on("error", (err) => reject(new Error(`Thumbnail capture failed: ${err.message}`)));
  });

  return { hlsPlaylistPath, thumbnailPath };
};

const uploadFile = async (filePath, s3Key, isPrivate = false, options = {}) => {
  try {
    return await uploadToS3(filePath, s3Key, isPrivate, options);
  } finally {
    if (options.autoCleanup !== false) {
      cleanupTempFile(filePath);
    }
  }
};

const uploadImageToS3 = async (filePath, folder = "images", options = {}) => {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new ApiError(400, "Image file not found");
  }

  const tmpOptimizedPath = path.join(
    process.cwd(),
    "tmp",
    "uploads",
    `opt-${Date.now()}-${Math.round(Math.random() * 1e9)}.webp`
  );

  try {
    let pipeline = sharp(filePath);
    if (options.width && options.height) {
      pipeline = pipeline.resize(options.width, options.height, {
        fit: options.fit || "cover",
      });
    } else if (options.maxWidth || options.maxHeight) {
      pipeline = pipeline.resize(options.maxWidth || null, options.maxHeight || null, {
        fit: "inside",
        withoutEnlargement: true,
      });
    }

    pipeline = pipeline.webp({ quality: options.quality || 80 });
    await pipeline.toFile(tmpOptimizedPath);

    const fileId = crypto.randomUUID();
    const s3Key = `uploads/${folder}/${fileId}.webp`;

    const result = await uploadToS3(tmpOptimizedPath, s3Key, options.isPrivate || false, {
      contentType: "image/webp",
    });

    return {
      url: result.url,
      key: result.key,
      publicId: result.key,
      isPrivate: result.isPrivate,
    };
  } catch (err) {
    console.warn("⚠️ [s3Upload] Image optimization failed, falling back to original:", err.message);
    const fileId = crypto.randomUUID();
    const ext = path.extname(filePath) || ".jpg";
    const s3Key = `uploads/${folder}/${fileId}${ext}`;
    const result = await uploadToS3(filePath, s3Key, options.isPrivate || false, {
      contentType: options.contentType,
    });
    return {
      url: result.url,
      key: result.key,
      publicId: result.key,
      isPrivate: result.isPrivate,
    };
  } finally {
    cleanupTempFile(filePath);
    cleanupTempFile(tmpOptimizedPath);
  }
};

const uploadVideoToS3 = async (filePath, folder = "videos/pitches", options = {}) => {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new ApiError(400, "Video file not found");
  }

  let videoMeta = { duration: 0, width: 0, height: 0, format: "mp4", bytes: 0 };
  try {
    videoMeta = await probeVideo(filePath);
  } catch (e) {
    console.warn("⚠️ [s3Upload] Video probe warning:", e.message);
  }

  if (options.minDuration !== undefined && videoMeta.duration < options.minDuration) {
    cleanupTempFile(filePath);
    throw new ApiError(
      400,
      `Video must be at least ${options.minDuration} seconds (got ${videoMeta.duration}s)`
    );
  }
  if (options.maxDuration !== undefined && videoMeta.duration > options.maxDuration) {
    cleanupTempFile(filePath);
    throw new ApiError(
      400,
      `Video must be at most ${options.maxDuration} seconds (got ${videoMeta.duration}s)`
    );
  }

  const videoId = crypto.randomUUID();
  const ext = path.extname(filePath).toLowerCase() || ".mp4";
  const videoKey = `uploads/${folder}/${videoId}${ext}`;
  const hlsDirKey = `uploads/${folder}/hls/${videoId}`;
  const thumbnailKey = `uploads/${folder}/thumbnails/${videoId}/thumb.jpg`;

  const tmpHlsDir = path.join(process.cwd(), "tmp", "uploads", `hls-${videoId}`);

  try {
    // 1. Upload main video file
    const mainVideoResult = await uploadToS3(filePath, videoKey, false, {
      contentType: `video/${ext.replace(".", "")}`,
    });

    let hlsUrl = mainVideoResult.url;
    let hlsKey = mainVideoResult.key;
    let thumbnailUrl = mainVideoResult.url;
    let thumbKey = mainVideoResult.key;

    // 2. Generate and upload HLS + Thumbnail if possible
    try {
      const { hlsPlaylistPath, thumbnailPath } = await generateHlsAndThumbnail(filePath, tmpHlsDir);

      // Upload HLS directory files
      const hlsFiles = fs.readdirSync(tmpHlsDir);
      for (const hFile of hlsFiles) {
        const localHPath = path.join(tmpHlsDir, hFile);
        const itemS3Key = `${hlsDirKey}/${hFile}`;
        const contentType = hFile.endsWith(".m3u8")
          ? "application/x-mpegURL"
          : hFile.endsWith(".ts")
          ? "video/MP2T"
          : "image/jpeg";
        const hRes = await uploadToS3(localHPath, itemS3Key, false, { contentType });
        if (hFile === "master.m3u8") {
          hlsUrl = hRes.url;
          hlsKey = hRes.key;
        }
      }

      // Upload Thumbnail
      if (fs.existsSync(thumbnailPath)) {
        const thumbRes = await uploadToS3(thumbnailPath, thumbnailKey, false, {
          contentType: "image/jpeg",
        });
        thumbnailUrl = thumbRes.url;
        thumbKey = thumbRes.key;
      }
    } catch (hlsErr) {
      console.warn("⚠️ [s3Upload] HLS/Thumbnail processing fallback:", hlsErr.message);
    }

    return {
      url: mainVideoResult.url,
      key: mainVideoResult.key,
      publicId: mainVideoResult.key,
      s3Key: mainVideoResult.key,
      videoKey: mainVideoResult.key,
      hlsUrl,
      hlsKey,
      thumbnailUrl,
      thumbnailKey: thumbKey,
      duration: videoMeta.duration,
      width: videoMeta.width,
      height: videoMeta.height,
      format: videoMeta.format,
      bytes: videoMeta.bytes,
    };
  } finally {
    cleanupTempFile(filePath);
    if (fs.existsSync(tmpHlsDir)) {
      try {
        fs.rmSync(tmpHlsDir, { recursive: true, force: true });
      } catch (e) {}
    }
  }
};

const uploadDocumentToS3 = async (filePath, folder = "documents", isPrivate = false, options = {}) => {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new ApiError(400, "Document file not found");
  }
  const fileId = crypto.randomUUID();
  const ext = path.extname(filePath) || ".pdf";
  const s3Key = `uploads/${folder}/${fileId}${ext}`;

  try {
    const result = await uploadToS3(filePath, s3Key, isPrivate, options);
    return {
      url: result.url,
      key: result.key,
      publicId: result.key,
      isPrivate: result.isPrivate,
    };
  } finally {
    cleanupTempFile(filePath);
  }
};

// Legacy Cloudinary API compatibility functions mapped to AWS S3
const uploadToCloudinary = async (filePath, options = {}) => {
  const isDoc = options.resource_type === "auto" || options.folder === "documents" || options.folder === "pitch-decks";
  if (isDoc) {
    return uploadDocumentToS3(filePath, options.folder || "documents", options.isPrivate || false, options);
  }
  return uploadImageToS3(filePath, options.folder || "images", options);
};

const uploadVideoToCloudinary = async (filePath) => {
  return uploadVideoToS3(filePath, "videos/pitches", { minDuration: 10, maxDuration: 120 });
};

const uploadImageToCloudinary = async (filePath, folder = "images") => {
  return uploadImageToS3(filePath, folder);
};

const uploadDocumentToCloudinary = async (filePath, folder = "documents") => {
  return uploadDocumentToS3(filePath, folder);
};

const deleteFromCloudinary = async (publicId, resourceType = "image") => {
  if (!publicId) return;
  return safeDeleteFromS3(publicId);
};

module.exports = {
  uploadFile,
  uploadImageToS3,
  uploadVideoToS3,
  uploadDocumentToS3,
  deleteFromS3,
  safeDeleteFromS3,
  safeDeleteManyFromS3,
  getPresignedUrl,
  cleanupTempFile,

  // Legacy compatibility exports
  uploadToCloudinary,
  uploadVideoToCloudinary,
  uploadImageToCloudinary,
  uploadDocumentToCloudinary,
  deleteFromCloudinary,
};
