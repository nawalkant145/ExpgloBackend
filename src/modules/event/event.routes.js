const express = require("express");
const router = express.Router();
const c = require("./event.controller");
const { authenticate, optionalAuthenticate } = require("../../middlewares/auth.middleware");
const { authorize } = require("../../middlewares/role.middleware");

// Public & Optional Auth Routes
router.get("/passes", optionalAuthenticate, c.getPasses);
router.get("/upcoming", optionalAuthenticate, c.getUpcomingEvents);
router.get("/my-bookings", authenticate, c.getMyBookedEvents);
router.get("/my-events", authenticate, c.getMyBookedEvents);
router.get("/booked", authenticate, c.getMyBookedEvents);
router.get("/registration/:registrationId", optionalAuthenticate, c.getRegistrationDetails);

// Event Order & Verification Routes
router.post("/verify-payment", optionalAuthenticate, c.verifyRegistrationPayment);
router.post("/:id/register-order", optionalAuthenticate, c.createRegistrationOrder);

// Single Event Details & Legacy Direct Registration
router.get("/:id", optionalAuthenticate, c.getEventById);
router.post("/:id/register", authenticate, c.registerForEvent);

// Admin Routes
router.post("/admin/create", authenticate, authorize("admin"), c.createEvent);
router.get("/admin/list", authenticate, authorize("admin"), c.getAdminEvents);
router.get("/admin/:id/registrations", authenticate, authorize("admin"), c.getEventRegistrations);
router.put("/admin/:id", authenticate, authorize("admin"), c.updateEvent);
router.delete("/admin/:id", authenticate, authorize("admin"), c.deleteEvent);

module.exports = router;
