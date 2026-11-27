

const aws = require("./aws");

module.exports = {
  config: () => console.warn("⚠️ [Deprecation] Cloudinary is migrated to AWS S3. Use src/config/aws.js."),
  v2: {
    config: () => console.warn("⚠️ [Deprecation] Cloudinary is migrated to AWS S3. Use src/config/aws.js."),
  },
  aws,
};
