// Deprecated: Cloudinary storage has been migrated to AWS S3.
// Re-exporting S3 client configuration for backward compatibility.
const aws = require("./aws");

module.exports = {
  config: () => console.warn("⚠️ [Deprecation] Cloudinary is migrated to AWS S3. Use src/config/aws.js."),
  v2: {
    config: () => console.warn("⚠️ [Deprecation] Cloudinary is migrated to AWS S3. Use src/config/aws.js."),
  },
  aws,
};
