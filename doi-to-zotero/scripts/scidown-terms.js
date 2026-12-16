// Playwright run-code. Call only in the verified paper's download flow.
async page => {
  if (!["https://www.scidown.cn", "https://scidown.cn"].includes(new URL(page.url()).origin))
    return "inspect";

  const box = page.getByRole("checkbox", {
    name: /^(?:我\s*)?(?:已阅读并\s*)?同意\s*《?\s*(?:网盘离线下载)?服务条款\s*》?\s*与\s*《?\s*免责声明\s*》?$/,
  }).filter({ visible: true });
  if (await box.count() !== 1) return "inspect";
  if (await box.isChecked()) return "checked";
  if (!await box.isEnabled()) return "inspect";
  await box.check({ timeout: 3000 });
  return await box.isChecked() ? "checked" : "inspect";
}
