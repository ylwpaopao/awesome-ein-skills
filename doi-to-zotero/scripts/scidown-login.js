// Playwright run-code. The password manager fills the form. Never read field values.
async page => {
  const url = new URL(page.url());
  if (url.origin !== "https://www.scidown.cn" || url.pathname !== "/wangpan/login.php")
    return "inspect";
  const login = page.getByRole("button", { name: /^登\s*[入录]$/ });
  if (await login.count() !== 1) return "inspect";
  const button = await login.elementHandle({ timeout: 3000 });
  const state = await button.evaluate(el => {
    const form = el.form;
    if (!form || form.method !== "post" || el.hasAttribute("formaction") ||
        el.hasAttribute("formmethod") || form.action !== "https://www.scidown.cn/wangpan/loginaction.php")
      return "inspect";

    // Without a placeholder or native required constraint, emptiness can be unknown.
    function status(field) {
      if (!field || field.disabled || field.type === "hidden") return "unknown";
      if (field.matches(":autofill")) return "filled";
      if (field.hasAttribute("placeholder"))
        return field.matches(":placeholder-shown") ? "empty" : "filled";
      if (field.required) return field.validity.valueMissing ? "empty" : "filled";
      return "unknown";
    }
    const credentials = [
      status(form.querySelector('input[name="username"]')),
      status(form.querySelector('input[name="password"][type="password"]')),
    ];
    if (credentials.includes("unknown")) return "inspect";
    if (credentials.includes("empty")) return "use-manager";
    const code = form.querySelector('input[name="vercode"]');
    if (code) {
      const challenge = status(code);
      if (challenge === "unknown") return "inspect";
      if (challenge === "empty") return "verification";
    }
    if (form.querySelector('input[name="agreement"]:not(:checked)')) return "account-terms";
    return form.matches(":valid") && !el.disabled ? "ready" : "inspect";
  });
  if (state !== "ready") return state;
  await button.click({ timeout: 3000 });
  return "submitted";
}
