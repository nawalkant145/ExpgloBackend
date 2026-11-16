const axios = require("axios");
const crypto = require("crypto");
const ApiError = require("../../utils/ApiError");

/**
 * Cashfree Payment Gateway Service (API Version: 2023-08-01)
 * Documentation: https://docs.cashfree.com/reference/pg-new-apis-endpoint
 */

const getCashfreeConfig = () => {
  const appId =
    process.env.CASHFREE_APP_ID ||
    process.env.CASHFREE_CLIENT_ID ||
    process.env.CF_APP_ID ||
    "";
  const secretKey =
    process.env.CASHFREE_SECRET_KEY ||
    process.env.CASHFREE_CLIENT_SECRET ||
    process.env.CF_SECRET_KEY ||
    "";
  const env = (
    process.env.CASHFREE_ENV ||
    process.env.NODE_ENV ||
    "sandbox"
  ).toLowerCase();

  const isProduction = env === "production" || env === "prod";
  const baseUrl = isProduction
    ? "https://api.cashfree.com/pg"
    : "https://sandbox.cashfree.com/pg";
  const apiVersion = process.env.CASHFREE_API_VERSION || "2023-08-01";

  return { appId, secretKey, baseUrl, apiVersion, isProduction };
};

const getHeaders = () => {
  const { appId, secretKey, apiVersion } = getCashfreeConfig();
  if (!appId || !secretKey) {
    console.warn(
      "[Cashfree Warning] CASHFREE_APP_ID or CASHFREE_SECRET_KEY is not set in environment."
    );
  }
  return {
    "x-api-version": apiVersion,
    "x-client-id": appId,
    "x-client-secret": secretKey,
    "Content-Type": "application/json",
  };
};

/**
 * Creates an order on Cashfree PG and returns order details including payment_session_id.
 *
 * @param {Object} params
 * @param {string} params.orderId - Unique alphanumeric order ID (up to 45 chars)
 * @param {number} params.orderAmount - Amount in Rupees (e.g. 499 or 499.50)
 * @param {string} [params.orderCurrency="INR"]
 * @param {Object} params.customerDetails - { customerId, customerName, customerEmail, customerPhone }
 * @param {Object} [params.orderMeta] - { returnUrl, notifyUrl }
 * @param {string} [params.orderNote]
 */
const createOrder = async ({
  orderId,
  orderAmount,
  orderCurrency = "INR",
  customerDetails = {},
  orderMeta = {},
  orderNote = "",
}) => {
  const { appId, secretKey, baseUrl, isProduction } = getCashfreeConfig();

  // Validate amount
  const amount = Number(orderAmount);
  if (isNaN(amount) || amount <= 0) {
    throw new ApiError(400, "Invalid order amount for payment");
  }

  // Format customer phone (strip country code prefix for clean 10-digit if needed)
  const rawPhone = String(customerDetails.customerPhone || customerDetails.phone || "").replace(/\D/g, "");
  const formattedPhone = rawPhone.length >= 10 ? rawPhone.slice(-10) : "9999999999";
  const customerId = String(
    customerDetails.customerId ||
      customerDetails.userId ||
      customerDetails._id ||
      `cust_${Date.now()}`
  ).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 50);

  const customerName = String(
    customerDetails.customerName || customerDetails.name || customerDetails.fullName || "Valued Customer"
  ).trim();
  const customerEmail = String(
    customerDetails.customerEmail || customerDetails.email || "customer@expglo.com"
  ).trim();

  // Clean order ID: Cashfree allows letters, numbers, hyphens, and underscores up to 45 characters
  const cleanOrderId = String(orderId || `order_${Date.now()}`)
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 45);

  const payload = {
    order_id: cleanOrderId,
    order_amount: Math.round(amount * 100) / 100, // Two decimal places in INR
    order_currency: orderCurrency || "INR",
    customer_details: {
      customer_id: customerId,
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: formattedPhone,
    },
    order_meta: {
      return_url: orderMeta.returnUrl || null,
      notify_url: orderMeta.notifyUrl || null,
    },
    order_note: String(orderNote || "").slice(0, 200),
  };

  // If Cashfree keys are not yet configured in dev environment, return a mock order session
  if (!appId || !secretKey) {
    console.warn(
      `[Cashfree Dev Mode] Keys missing. Generating local mock order for orderId: ${cleanOrderId}`
    );
    return {
      cf_order_id: `cf_mock_${Date.now()}`,
      order_id: cleanOrderId,
      order_amount: payload.order_amount,
      order_currency: payload.order_currency,
      payment_session_id: `session_mock_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      order_status: "ACTIVE",
      environment: "sandbox",
      isDevMock: true,
    };
  }

  try {
    const response = await axios.post(`${baseUrl}/orders`, payload, {
      headers: getHeaders(),
      timeout: 15000,
    });

    const data = response.data;
    return {
      cf_order_id: data.cf_order_id,
      order_id: data.order_id,
      order_amount: data.order_amount,
      order_currency: data.order_currency,
      payment_session_id: data.payment_session_id,
      order_status: data.order_status,
      environment: isProduction ? "production" : "sandbox",
      raw: data,
    };
  } catch (err) {
    const errorData = err.response?.data;
    const errorMsg =
      errorData?.message ||
      errorData?.error ||
      err.message ||
      "Failed to create Cashfree order";
    console.error(
      `[Cashfree Order Error] Status: ${err.response?.status} | Message: ${errorMsg}`,
      errorData
    );
    throw new ApiError(
      err.response?.status || 500,
      `Cashfree Gateway Error: ${errorMsg}`
    );
  }
};

/**
 * Fetch Order details from Cashfree
 */
const getOrder = async (orderId) => {
  const { appId, secretKey, baseUrl } = getCashfreeConfig();
  if (!appId || !secretKey) {
    return { order_id: orderId, order_status: "PAID", isDevMock: true };
  }

  const cleanOrderId = String(orderId).trim();
  try {
    const response = await axios.get(`${baseUrl}/orders/${cleanOrderId}`, {
      headers: getHeaders(),
      timeout: 10000,
    });
    return response.data;
  } catch (err) {
    const errorData = err.response?.data;
    const msg = errorData?.message || err.message || "Failed to fetch Cashfree order";
    console.error(`[Cashfree Fetch Order Error] ${msg}`);
    throw new ApiError(err.response?.status || 500, msg);
  }
};

/**
 * Fetch Payments list for an order from Cashfree
 */
const getOrderPayments = async (orderId) => {
  const { appId, secretKey, baseUrl } = getCashfreeConfig();
  if (!appId || !secretKey) {
    return [
      {
        cf_payment_id: `cf_mock_pay_${Date.now()}`,
        payment_status: "SUCCESS",
        payment_amount: 0,
        payment_currency: "INR",
        isDevMock: true,
      },
    ];
  }

  const cleanOrderId = String(orderId).trim();
  try {
    const response = await axios.get(`${baseUrl}/orders/${cleanOrderId}/payments`, {
      headers: getHeaders(),
      timeout: 10000,
    });
    return Array.isArray(response.data) ? response.data : [];
  } catch (err) {
    const errorData = err.response?.data;
    const msg =
      errorData?.message || err.message || "Failed to fetch order payments from Cashfree";
    console.warn(`[Cashfree Payments Fetch Warning] ${msg}`);
    return [];
  }
};

/**
 * Verify payment status for an order.
 * Checks Cashfree PG to ensure a payment attempt has status === "SUCCESS" or order_status === "PAID".
 */
const verifyPayment = async (orderId, expectedAmountRupees = null) => {
  const cleanOrderId = String(orderId || "").trim();
  if (!cleanOrderId) {
    return {
      isSuccess: false,
      isPaid: false,
      message: "Order ID is missing for Cashfree verification",
    };
  }

  // Handle mock orders
  if (cleanOrderId.startsWith("order_dev_") || cleanOrderId.startsWith("cf_mock_") || cleanOrderId.includes("mock")) {
    const mockId = `cf_mock_pay_${Date.now()}`;
    return {
      isSuccess: true,
      isPaid: true,
      paymentId: mockId,
      cfPaymentId: mockId,
      orderStatus: "PAID",
      paymentAmount: expectedAmountRupees || 0,
      paymentMethod: "Cashfree Mock",
      isDevMock: true,
    };
  }

  const payments = await getOrderPayments(cleanOrderId);

  // Find any successful payment attempt
  const successfulPayment = payments.find(
    (p) => String(p.payment_status).toUpperCase() === "SUCCESS"
  );

  if (successfulPayment) {
    const paymentId = String(
      successfulPayment.cf_payment_id || successfulPayment.payment_id || `cf_pay_${Date.now()}`
    );
    return {
      isSuccess: true,
      isPaid: true,
      paymentId,
      cfPaymentId: paymentId,
      orderStatus: "PAID",
      paymentAmount: successfulPayment.payment_amount,
      paymentMethod: successfulPayment.payment_group || "Cashfree PG",
      paymentTime: successfulPayment.payment_time,
      payment: successfulPayment,
    };
  }

  // If no successful entry in payments array, check the order status directly
  const order = await getOrder(cleanOrderId).catch(() => null);
  const orderStatus = String(order?.order_status || "").toUpperCase();

  console.log("[Cashfree Order Verification Check]", {
    orderId: cleanOrderId,
    orderStatus,
    paymentsCount: payments?.length || 0,
    paymentStatuses: payments.map((p) => p.payment_status),
  });

  if (order && (orderStatus === "PAID" || orderStatus === "COMPLETED")) {
    const paymentId = `cf_paid_${cleanOrderId}`;
    return {
      isSuccess: true,
      isPaid: true,
      paymentId,
      cfPaymentId: paymentId,
      orderStatus,
      paymentAmount: order.order_amount,
      paymentMethod: "Cashfree PG",
      payment: order,
    };
  }

  return {
    isSuccess: false,
    isPaid: false,
    orderStatus: orderStatus || "PENDING",
    message: "No successful payment found on Cashfree for this order.",
    payments,
  };
};

/**
 * Verify Cashfree Webhook Signature
 * Cashfree computes signature as: base64(HMAC-SHA256(timestamp + rawBody, secretKey))
 */
const verifyWebhookSignature = (rawBody, signature, timestamp) => {
  const { secretKey } = getCashfreeConfig();
  if (!secretKey || !signature || !timestamp) return false;

  try {
    const payload = `${timestamp}${rawBody}`;
    const expected = crypto
      .createHmac("sha256", secretKey)
      .update(payload)
      .digest("base64");

    return expected === signature;
  } catch (err) {
    console.error("[Cashfree Webhook Signature Error]:", err.message);
    return false;
  }
};

module.exports = {
  getCashfreeConfig,
  createOrder,
  getOrder,
  getOrderPayments,
  verifyPayment,
  verifyWebhookSignature,
};
