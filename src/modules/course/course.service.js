const Course = require("./course.model");
const Enrollment = require("../enrollment/enrollment.model");
const ApiError = require("../../utils/ApiError");
const {
  uploadImageToS3,
  uploadVideoToS3,
  uploadDocumentToS3,
  safeDeleteFromS3,
} = require("../../utils/s3Upload");

const slugify = (text) =>
  text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\w\-]+/g, "")
    .replace(/\-\-+/g, "-");

                                             
const createCourse = async (adminId, courseData, files = {}) => {
  const { title, description, category, level, price, tags, status } = courseData;

  if (!title || title.trim().length < 3) {
    throw new ApiError(400, "Course title is required (at least 3 characters)");
  }

  let thumbnailUrl = "";
  let thumbnailKey = "";
  let previewVideoUrl = "";
  let previewVideoKey = "";

  if (files.thumbnail && files.thumbnail[0]) {
    const uploadedThumb = await uploadImageToS3(
      files.thumbnail[0].path,
      "courses/thumbnails"
    );
    thumbnailUrl = uploadedThumb.url;
    thumbnailKey = uploadedThumb.key;
  }

  if (files.previewVideo && files.previewVideo[0]) {
    const uploadedVideo = await uploadVideoToS3(
      files.previewVideo[0].path,
      "courses/previews"
    );
    previewVideoUrl = uploadedVideo.url;
    previewVideoKey = uploadedVideo.key;
  }

  let parsedTags = [];
  if (tags) {
    parsedTags = Array.isArray(tags)
      ? tags
      : tags.split(",").map((t) => t.trim()).filter(Boolean);
  }

  const course = await Course.create({
    founderId: adminId,
    title: title.trim(),
    slug: `${slugify(title.trim())}-${Date.now().toString(36)}`,
    description: description || "",
    category: category || "General",
    level: level || "all-levels",
    price: price !== undefined ? Number(price) : 0,
    status: status || "published",
    tags: parsedTags,
    thumbnailUrl,
    thumbnailPublicId: thumbnailKey,
    thumbnailKey,
    previewVideoUrl,
    previewVideoPublicId: previewVideoKey,
    previewVideoKey,
    modules: [],
  });

  return course;
};

                                                 
const getAdminCourses = async (query = {}) => {
  const { status, limit = 50, page = 1 } = query;
  const filter = { status: { $ne: "deleted" } };

  if (status) {
    filter.status = status;
  }

  const skip = (Number(page) - 1) * Number(limit);

  const [courses, total] = await Promise.all([
    Course.find(filter)
      .populate("founderId", "name email avatar title companyName")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(limit)),
    Course.countDocuments(filter),
  ]);

  return {
    courses,
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      pages: Math.ceil(total / Number(limit)),
    },
  };
};

                                               
const updateCourse = async (courseId, adminId, updateData, files = {}) => {
  const course = await Course.findOne({ _id: courseId, status: { $ne: "deleted" } });
  if (!course) {
    throw new ApiError(404, "Course not found");
  }

  const allowedFields = [
    "title",
    "description",
    "category",
    "level",
    "price",
    "status",
    "tags",
  ];

  allowedFields.forEach((field) => {
    if (updateData[field] !== undefined) {
      if (field === "tags") {
        course.tags = Array.isArray(updateData.tags)
          ? updateData.tags
          : updateData.tags.split(",").map((t) => t.trim()).filter(Boolean);
      } else if (field === "price") {
        course.price = Number(updateData.price);
      } else if (field === "title") {
        course.title = updateData.title.trim();
        course.slug = `${slugify(updateData.title.trim())}-${Date.now().toString(36)}`;
      } else {
        course[field] = updateData[field];
      }
    }
  });

  if (files.thumbnail && files.thumbnail[0]) {
    const oldKey = course.thumbnailKey || course.thumbnailPublicId;
    const uploadedThumb = await uploadImageToS3(
      files.thumbnail[0].path,
      "courses/thumbnails"
    );
    course.thumbnailUrl = uploadedThumb.url;
    course.thumbnailKey = uploadedThumb.key;
    course.thumbnailPublicId = uploadedThumb.key;
    if (oldKey) await safeDeleteFromS3(oldKey);
  }

  if (files.previewVideo && files.previewVideo[0]) {
    const oldKey = course.previewVideoKey || course.previewVideoPublicId;
    const uploadedVideo = await uploadVideoToS3(
      files.previewVideo[0].path,
      "courses/previews"
    );
    course.previewVideoUrl = uploadedVideo.url;
    course.previewVideoKey = uploadedVideo.key;
    course.previewVideoPublicId = uploadedVideo.key;
    if (oldKey) await safeDeleteFromS3(oldKey);
  }

  await course.save();
  return course;
};

                                       
const deleteCourse = async (courseId, adminId) => {
  const course = await Course.findOne({ _id: courseId, status: { $ne: "deleted" } });
  if (!course) {
    throw new ApiError(404, "Course not found");
  }

  if (course.thumbnailKey) await safeDeleteFromS3(course.thumbnailKey);
  if (course.thumbnailPublicId) await safeDeleteFromS3(course.thumbnailPublicId);
  if (course.previewVideoKey) await safeDeleteFromS3(course.previewVideoKey);
  if (course.previewVideoPublicId) await safeDeleteFromS3(course.previewVideoPublicId);

  for (const mod of course.modules) {
    for (const lesson of mod.lessons) {
      if (lesson.videoKey) await safeDeleteFromS3(lesson.videoKey);
      if (lesson.cloudinaryPublicId) await safeDeleteFromS3(lesson.cloudinaryPublicId);
      if (lesson.thumbnailKey) await safeDeleteFromS3(lesson.thumbnailKey);
      if (lesson.thumbnailPublicId) await safeDeleteFromS3(lesson.thumbnailPublicId);
      if (lesson.documentKey) await safeDeleteFromS3(lesson.documentKey);
      if (lesson.documentPublicId) await safeDeleteFromS3(lesson.documentPublicId);
    }
  }

  course.status = "deleted";
  course.deletedAt = new Date();
  await course.save();

  return { message: "Course deleted successfully" };
};

                                                                 
const addLesson = async (courseId, adminId, lessonData, files = {}) => {
  const course = await Course.findOne({ _id: courseId, status: { $ne: "deleted" } });
  if (!course) {
    throw new ApiError(404, "Course not found");
  }

  const { title, description, moduleTitle, moduleIndex, isPreview, order } = lessonData;

  if (!title || title.trim().length === 0) {
    throw new ApiError(400, "Lesson title is required");
  }

  let videoUrl = "";
  let videoKey = "";
  let duration = 0;
  let documentUrl = "";
  let documentKey = "";
  let thumbnailUrl = "";
  let thumbnailKey = "";

  if (files.video && files.video[0]) {
    const uploadedVideo = await uploadVideoToS3(files.video[0].path, "courses/lessons");
    videoUrl = uploadedVideo.url;
    videoKey = uploadedVideo.key;
    duration = uploadedVideo.duration || 0;
  }

  const thumbFile = (files.thumbnail && files.thumbnail[0]) || (files.lessonThumbnail && files.lessonThumbnail[0]);
  if (thumbFile) {
    const uploadedThumb = await uploadImageToS3(
      thumbFile.path,
      "courses/lesson-thumbnails"
    );
    thumbnailUrl = uploadedThumb.url;
    thumbnailKey = uploadedThumb.key;
  }

  if (files.document && files.document[0]) {
    const uploadedDoc = await uploadDocumentToS3(
      files.document[0].path,
      "courses/documents"
    );
    documentUrl = uploadedDoc.url;
    documentKey = uploadedDoc.key;
  }

  let modIdx = moduleIndex !== undefined ? Number(moduleIndex) : -1;
  let targetModule;

  if (modIdx >= 0 && course.modules[modIdx]) {
    targetModule = course.modules[modIdx];
  } else if (moduleTitle) {
    targetModule = course.modules.find(
      (m) => m.title.toLowerCase() === moduleTitle.trim().toLowerCase()
    );
    if (!targetModule) {
      course.modules.push({
        title: moduleTitle.trim(),
        order: course.modules.length + 1,
        lessons: [],
      });
      targetModule = course.modules[course.modules.length - 1];
    }
  } else {
    if (course.modules.length === 0) {
      course.modules.push({
        title: "Module 1: Getting Started",
        order: 1,
        lessons: [],
      });
    }
    targetModule = course.modules[0];
  }

  const newLesson = {
    title: title.trim(),
    description: description || "",
    order: order ? Number(order) : targetModule.lessons.length + 1,
    videoUrl,
    videoKey,
    cloudinaryPublicId: videoKey,
    thumbnailUrl,
    thumbnailKey,
    thumbnailPublicId: thumbnailKey,
    duration,
    isPreview: Boolean(isPreview === "true" || isPreview === true),
    documentUrl,
    documentKey,
    documentPublicId: documentKey,
  };

  targetModule.lessons.push(newLesson);
  await course.save();

  return course;
};

                                                   
const updateLesson = async (
  courseId,
  adminId,
  lessonId,
  updateData,
  files = {}
) => {
  const course = await Course.findOne({ _id: courseId, status: { $ne: "deleted" } });
  if (!course) {
    throw new ApiError(404, "Course not found");
  }

  let targetLesson;
  for (const mod of course.modules) {
    const found = mod.lessons.id(lessonId);
    if (found) {
      targetLesson = found;
      break;
    }
  }

  if (!targetLesson) {
    throw new ApiError(404, "Lesson not found in this course");
  }

  if (updateData.title) targetLesson.title = updateData.title.trim();
  if (updateData.description !== undefined)
    targetLesson.description = updateData.description;
  if (updateData.order !== undefined)
    targetLesson.order = Number(updateData.order);
  if (updateData.isPreview !== undefined)
    targetLesson.isPreview = Boolean(
      updateData.isPreview === "true" || updateData.isPreview === true
    );

  if (files.video && files.video[0]) {
    const oldKey = targetLesson.videoKey || targetLesson.cloudinaryPublicId;
    const uploadedVideo = await uploadVideoToS3(files.video[0].path, "courses/lessons");
    targetLesson.videoUrl = uploadedVideo.url;
    targetLesson.videoKey = uploadedVideo.key;
    targetLesson.cloudinaryPublicId = uploadedVideo.key;
    targetLesson.duration = uploadedVideo.duration || 0;
    if (oldKey) await safeDeleteFromS3(oldKey);
  }

  const thumbFile = (files.thumbnail && files.thumbnail[0]) || (files.lessonThumbnail && files.lessonThumbnail[0]);
  if (thumbFile) {
    const oldKey = targetLesson.thumbnailKey || targetLesson.thumbnailPublicId;
    const uploadedThumb = await uploadImageToS3(
      thumbFile.path,
      "courses/lesson-thumbnails"
    );
    targetLesson.thumbnailUrl = uploadedThumb.url;
    targetLesson.thumbnailKey = uploadedThumb.key;
    targetLesson.thumbnailPublicId = uploadedThumb.key;
    if (oldKey) await safeDeleteFromS3(oldKey);
  }

  if (files.document && files.document[0]) {
    const oldKey = targetLesson.documentKey || targetLesson.documentPublicId;
    const uploadedDoc = await uploadDocumentToS3(
      files.document[0].path,
      "courses/documents"
    );
    targetLesson.documentUrl = uploadedDoc.url;
    targetLesson.documentKey = uploadedDoc.key;
    targetLesson.documentPublicId = uploadedDoc.key;
    if (oldKey) await safeDeleteFromS3(oldKey);
  }

  await course.save();
  return course;
};

                                                       
const deleteLesson = async (courseId, adminId, lessonId) => {
  const course = await Course.findOne({ _id: courseId, status: { $ne: "deleted" } });
  if (!course) {
    throw new ApiError(404, "Course not found");
  }

  let foundLesson = false;
  for (const mod of course.modules) {
    const lesson = mod.lessons.id(lessonId);
    if (lesson) {
      if (lesson.videoKey) await safeDeleteFromS3(lesson.videoKey);
      if (lesson.cloudinaryPublicId) await safeDeleteFromS3(lesson.cloudinaryPublicId);
      if (lesson.thumbnailKey) await safeDeleteFromS3(lesson.thumbnailKey);
      if (lesson.thumbnailPublicId) await safeDeleteFromS3(lesson.thumbnailPublicId);
      if (lesson.documentKey) await safeDeleteFromS3(lesson.documentKey);
      if (lesson.documentPublicId) await safeDeleteFromS3(lesson.documentPublicId);
      mod.lessons.pull(lessonId);
      foundLesson = true;
      break;
    }
  }

  if (!foundLesson) {
    throw new ApiError(404, "Lesson not found in this course");
  }

  await course.save();
  return course;
};

                                                      
const getPublishedCourses = async (query = {}) => {
  const { category, level, search, limit = 20, page = 1 } = query;
  const filter = { status: "published" };

  if (category) {
    filter.category = category;
  }

  if (level) {
    filter.level = level;
  }

  if (search) {
    filter.title = { $regex: search, $options: "i" };
  }

  const skip = (Number(page) - 1) * Number(limit);

  const [courses, total] = await Promise.all([
    Course.find(filter)
      .populate("founderId", "name email avatar title companyName")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(limit)),
    Course.countDocuments(filter),
  ]);

  return {
    courses,
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      pages: Math.ceil(total / Number(limit)),
    },
  };
};

                                                                                     
const getCourseById = async (courseId, user = null) => {
  const course = await Course.findOne({
    _id: courseId,
    status: { $ne: "deleted" },
  }).populate("founderId", "name email avatar title companyName");

  if (!course) {
    throw new ApiError(404, "Course not found");
  }

  const isAdmin = user && user.role === "admin";

                                                                    
  if (course.status !== "published" && !isAdmin) {
    throw new ApiError(403, "This course is not published yet");
  }

                                            
  let isEnrolled = false;
  if (user && (user.role === "founder" || user.role === "investor")) {
    const enrollment = await Enrollment.findOne({
      userId: user._id,
      courseId,
      status: "active",
    });
    if (enrollment) {
      isEnrolled = true;
    }
  }

  const courseObj = course.toObject();

                                                                   
  if (isAdmin || course.price === 0 || isEnrolled) {
    courseObj.isEnrolled = true;
    return courseObj;
  }

                                                                       
  courseObj.isEnrolled = false;
  if (courseObj.modules && Array.isArray(courseObj.modules)) {
    courseObj.modules = courseObj.modules.map((mod) => {
      if (mod.lessons && Array.isArray(mod.lessons)) {
        mod.lessons = mod.lessons.map((lesson) => {
          if (lesson.isPreview) {
            return { ...lesson, isLocked: false };
          }
          return {
            ...lesson,
            videoUrl: "",
            cloudinaryPublicId: "",
            documentUrl: "",
            documentPublicId: "",
            isLocked: true,
          };
        });
      }
      return mod;
    });
  }

  return courseObj;
};

module.exports = {
  createCourse,
  getAdminCourses,
  updateCourse,
  deleteCourse,
  addLesson,
  updateLesson,
  deleteLesson,
  getPublishedCourses,
  getCourseById,
};
