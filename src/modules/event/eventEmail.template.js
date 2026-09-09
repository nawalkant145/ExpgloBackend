/**
 * Generates HTML email template for Event Registration Confirmation and Payment Receipt.
 */
const generateEventRegistrationEmailHtml = ({
  registrationId,
  fullName,
  email,
  phoneNumber,
  participantType,
  selectedPassTitle,
  amount,
  eventTitle,
  eventStartDate,
  eventLocation,
  meetingUrl,
  receipt,
}) => {
  const formattedDate = eventStartDate
    ? new Date(eventStartDate).toLocaleString("en-IN", {
        dateStyle: "full",
        timeStyle: "short",
        timeZone: "Asia/Kolkata",
      })
    : "TBA";

  const displayRole = participantType
    ? participantType.charAt(0).toUpperCase() + participantType.slice(1)
    : "Participant";

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Event Registration Confirmed - EXPGLO FUND</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f3f4f6; margin: 0; padding: 24px; color: #111827;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 36px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
    
    <!-- Header -->
    <div style="text-align: center; border-bottom: 2px solid #ecfdf5; padding-bottom: 24px; margin-bottom: 24px;">
      <div style="display: inline-block; background-color: #d1fae5; color: #065f46; font-size: 13px; font-weight: 700; padding: 6px 16px; border-radius: 9999px; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 12px;">
        🎉 Registration Confirmed
      </div>
      <h1 style="color: #0F4A2E; font-size: 24px; font-weight: 800; margin: 0 0 6px 0; letter-spacing: -0.5px;">EXPGLO FUND</h1>
      <p style="color: #4b5563; font-size: 15px; margin: 0;">Official Registration & Payment Receipt</p>
    </div>

    <p style="font-size: 16px; line-height: 24px; color: #374151; margin-bottom: 20px;">
      Dear <strong>${fullName}</strong>,
    </p>

    <p style="font-size: 15px; line-height: 24px; color: #4b5563; margin-bottom: 24px;">
      Your registration for <strong>${eventTitle}</strong> has been successfully confirmed. Below are your event details and payment summary.
    </p>

    <!-- Event Details Card -->
    <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 20px; margin-bottom: 24px;">
      <h3 style="color: #166534; font-size: 16px; font-weight: 700; margin: 0 0 12px 0;">📅 Event Information</h3>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #1f2937;">
        <tr>
          <td style="padding: 6px 0; color: #4b5563; font-weight: 500; width: 35%;">Event Title:</td>
          <td style="padding: 6px 0; font-weight: 700; color: #0F4A2E;">${eventTitle}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; color: #4b5563; font-weight: 500;">Date & Time:</td>
          <td style="padding: 6px 0; font-weight: 600;">${formattedDate}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; color: #4b5563; font-weight: 500;">Location:</td>
          <td style="padding: 6px 0; font-weight: 600;">${eventLocation || "Online"}</td>
        </tr>
        ${
          meetingUrl
            ? `<tr>
                <td style="padding: 6px 0; color: #4b5563; font-weight: 500;">Join Link:</td>
                <td style="padding: 6px 0;"><a href="${meetingUrl}" target="_blank" style="color: #059669; font-weight: 600; text-decoration: underline;">Join Event Room</a></td>
               </tr>`
            : ""
        }
      </table>
    </div>

    <!-- Registration Summary Card -->
    <div style="background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 12px; padding: 20px; margin-bottom: 24px;">
      <h3 style="color: #111827; font-size: 16px; font-weight: 700; margin: 0 0 12px 0;">📋 Registration & Payment Details</h3>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #374151;">
        <tr>
          <td style="padding: 6px 0; color: #6b7280; width: 40%;">Registration ID:</td>
          <td style="padding: 6px 0; font-family: monospace; font-weight: 700; color: #111827;">${registrationId}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; color: #6b7280;">Participant Name:</td>
          <td style="padding: 6px 0; font-weight: 600;">${fullName}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; color: #6b7280;">Email Address:</td>
          <td style="padding: 6px 0; font-weight: 600;">${email}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; color: #6b7280;">Phone Number:</td>
          <td style="padding: 6px 0; font-weight: 600;">${phoneNumber}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; color: #6b7280;">Participant Type:</td>
          <td style="padding: 6px 0; font-weight: 600;">${displayRole}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; color: #6b7280;">Selected Pass:</td>
          <td style="padding: 6px 0; font-weight: 700; color: #059669;">${selectedPassTitle}</td>
        </tr>
        ${
          receipt
            ? `<tr>
                <td style="padding: 6px 0; color: #6b7280;">Receipt ID:</td>
                <td style="padding: 6px 0; font-family: monospace;">${receipt}</td>
               </tr>`
            : ""
        }
        <tr style="border-top: 1px dashed #d1d5db;">
          <td style="padding: 12px 0 6px 0; font-size: 15px; font-weight: 700; color: #111827;">Amount Paid:</td>
          <td style="padding: 12px 0 6px 0; font-size: 16px; font-weight: 800; color: #059669;">₹${amount} INR</td>
        </tr>
        <tr>
          <td style="padding: 4px 0; color: #6b7280;">Payment Status:</td>
          <td style="padding: 4px 0;"><span style="color: #059669; font-weight: 700;">Paid ✅</span></td>
        </tr>
      </table>
    </div>

    <p style="font-size: 13px; line-height: 20px; color: #6b7280; text-align: center; margin-bottom: 20px;">
      This email serves as your official entry ticket and payment confirmation. Please keep it for your records.
    </p>

    <hr style="border: none; border-top: 1px solid #f3f4f6; margin: 24px 0;" />
    
    <p style="font-size: 12px; color: #9ca3af; text-align: center; margin: 0;">
      © ${new Date().getFullYear()} EXPGLO FUND. All rights reserved.
    </p>
  </div>
</body>
</html>
  `;
};

module.exports = { generateEventRegistrationEmailHtml };
