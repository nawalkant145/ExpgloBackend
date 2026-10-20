const asyncHandler = require("../../utils/asyncHandler");
const ApiResponse = require("../../utils/ApiResponse");
const ApiError = require("../../utils/ApiError");
const eventService = require("./event.service");

const getPasses = asyncHandler(async (req, res) => {
  const participantType = req.query.participantType || req.user?.role || "";
  const eventId = req.query.eventId || req.query.id || "";
  const passes = await eventService.getPassConfig(eventId, participantType);
  res.json(new ApiResponse(200, { passes }, "Registration passes fetched successfully"));
});

const createRegistrationOrder = asyncHandler(async (req, res) => {
  const result = await eventService.createRegistrationOrder(
    req.params.id,
    req.body,
    req.user || null
  );
  res.json(new ApiResponse(200, result, "Registration order created successfully"));
});

const verifyRegistrationPayment = asyncHandler(async (req, res) => {
  const result = await eventService.verifyAndFulfillRegistration(req.body);
  res.json(new ApiResponse(200, result, "Registration payment verified and confirmed"));
});

const getRegistrationDetails = asyncHandler(async (req, res) => {
  const result = await eventService.getRegistrationById(req.params.registrationId);
  res.json(new ApiResponse(200, result, "Registration details fetched successfully"));
});

const getUpcomingEvents = asyncHandler(async (req, res) => {
  const userId = req.user?._id || null;
  const result = await eventService.getUpcomingEvents(userId, req.query);
  res.json(new ApiResponse(200, result, "Upcoming events fetched successfully"));
});

const getEventById = asyncHandler(async (req, res) => {
  const userId = req.user?._id || null;
  const event = await eventService.getEventById(req.params.id, userId);
  res.json(new ApiResponse(200, { event }, "Event details fetched successfully"));
});

const registerForEvent = asyncHandler(async (req, res) => {
  const result = await eventService.registerForEvent(req.params.id, req.user || null, req.body);
  res.json(new ApiResponse(200, result, "Event registration order created successfully"));
});

const getMyBookedEvents = asyncHandler(async (req, res) => {
  const userId = req.user?._id || null;
  const userEmail = req.user?.email || null;
  const result = await eventService.getUserBookedEvents(userId, userEmail, req.query);
  res.json(new ApiResponse(200, result, "User booked events fetched successfully"));
});

// Admin Controllers
const createEvent = asyncHandler(async (req, res) => {
  const event = await eventService.createEvent(req.user._id, req.body);
  res.json(new ApiResponse(201, { event }, "Event created successfully"));
});

const updateEvent = asyncHandler(async (req, res) => {
  const event = await eventService.updateEvent(req.params.id, req.body);
  res.json(new ApiResponse(200, { event }, "Event updated successfully"));
});

const deleteEvent = asyncHandler(async (req, res) => {
  const event = await eventService.deleteEvent(req.params.id);
  res.json(new ApiResponse(200, { event }, "Event deleted successfully"));
});

const getAdminEvents = asyncHandler(async (req, res) => {
  const result = await eventService.getAdminEvents(req.query);
  res.json(new ApiResponse(200, result, "Admin events list fetched successfully"));
});

const getEventRegistrations = asyncHandler(async (req, res) => {
  const result = await eventService.getEventRegistrations(req.params.id, req.query);
  res.json(new ApiResponse(200, result, "Event registrations fetched successfully"));
});

module.exports = {
  getPasses,
  createRegistrationOrder,
  verifyRegistrationPayment,
  getRegistrationDetails,
  getUpcomingEvents,
  getEventById,
  registerForEvent,
  getMyBookedEvents,
  createEvent,
  updateEvent,
  deleteEvent,
  getAdminEvents,
  getEventRegistrations,
};
