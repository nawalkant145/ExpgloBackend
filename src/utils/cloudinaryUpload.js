// Backward compatibility wrapper mapping Cloudinary imports to AWS S3 storage
const s3Upload = require("./s3Upload");

module.exports = {
  uploadToCloudinary: s3Upload.uploadToCloudinary,
  uploadVideoToCloudinary: s3Upload.uploadVideoToCloudinary,
  uploadImageToCloudinary: s3Upload.uploadImageToCloudinary,
  uploadDocumentToCloudinary: s3Upload.uploadDocumentToCloudinary,
  deleteFromCloudinary: s3Upload.deleteFromCloudinary,
  cleanupTempFile: s3Upload.cleanupTempFile,
};
