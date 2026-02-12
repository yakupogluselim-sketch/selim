// Minimal mail helper: uses SendGrid when configured, otherwise logs stub.
const send = async ({ to, subject, text, html }) => {
  const key = process.env.SENDGRID_API_KEY;
  const from = process.env.MAIL_FROM || "noreply@local.test";
  if (!key) {
    console.log("[mail stub] send", { from, to, subject });
    return { ok: true, stub: true };
  }

  try {
    const sg = require("@sendgrid/mail");
    sg.setApiKey(key);
    const msg = { to, from, subject, text, html };
    const resp = await sg.send(msg);
    return { ok: true, resp };
  } catch (e) {
    console.error("sendgrid error:", e);
    return { ok: false, error: String(e) };
  }
};

module.exports = { send };
