// Sign-up form: checks the fields, asks the create-checkout function for a Stripe link, and goes there.
// The server checks everything again; these checks only save a round trip.
(function () {
  const form = document.getElementById("form");
  const alertBox = document.getElementById("alert");
  const go = document.getElementById("go");
  const pw = document.getElementById("password");

  document.getElementById("toggle").addEventListener("click", (e) => {
    const show = pw.type === "password";
    pw.type = show ? "text" : "password";
    e.target.textContent = show ? "Hide" : "Show";
    e.target.setAttribute("aria-label", show ? "Hide password" : "Show password");
  });

  const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function setError(name, text) {
    const input = document.getElementById(name);
    const slot = form.querySelector(`[data-for="${name}"]`);
    if (slot) slot.textContent = text || "";
    if (input) input.setAttribute("aria-invalid", text ? "true" : "false");
  }

  function check(v) {
    const e = {};
    if (v.org_name.length < 2) e.org_name = "Enter your organization's name.";
    if (v.full_name.length < 2) e.full_name = "Enter your full name.";
    if (!USERNAME_RE.test(v.username)) e.username = "Use 3 to 30 letters, digits, dots, dashes or underscores.";
    if (v.password.length < 8) e.password = "Use at least 8 characters.";
    else if (v.password.length > 72) e.password = "Use at most 72 characters.";
    else if (v.password.toLowerCase().includes(v.username) && v.username) e.password = "The password must not contain the username.";
    if (!(v.seats >= 1 && v.seats <= 500)) e.seats = "1 to 500.";
    if (!EMAIL_RE.test(v.billing_email)) e.billing_email = "Enter a valid email.";
    return e;
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    alertBox.hidden = true;
    const v = {
      org_name: form.org_name.value.trim(),
      full_name: form.full_name.value.trim(),
      username: form.username.value.trim().toLowerCase(),
      password: form.password.value,
      seats: Math.floor(Number(form.seats.value)),
      billing_email: form.billing_email.value.trim(),
    };
    const errors = check(v);
    for (const name of Object.keys(v)) setError(name, errors[name]);
    if (Object.keys(errors).length) return form.querySelector('[aria-invalid="true"]')?.focus();

    go.disabled = true;
    go.textContent = "One moment…";
    try {
      const res = await fetch(`${window.SHOUT.functionsUrl}/create-checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(v),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) { window.location.href = data.url; return; }
      if (data.field) { setError(data.field, data.error); document.getElementById(data.field)?.focus(); }
      else { alertBox.textContent = data.error || "Something went wrong. Try again."; alertBox.hidden = false; }
    } catch {
      alertBox.textContent = "Could not reach the server. Check your connection and try again.";
      alertBox.hidden = false;
    }
    go.disabled = false;
    go.textContent = "Continue to payment";
  });
})();
