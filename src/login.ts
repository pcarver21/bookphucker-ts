import type { BrowserContext, Page } from "patchright";
import type { Reporter } from "./reporter.js";

const domain = "bookwalker.jp";
const profileUrl = `https://member.${domain}/app/03/my/profile`;
const captchaFrame = "iframe[src^='https://www.recaptcha.net/recaptcha/api2/bframe']";

export class RequiresCaptcha extends Error {}

async function validateLogin(page: Page): Promise<boolean> {
  await page.goto(profileUrl);
  if ((await page.content()).includes("ES0001")) return false;
  return page.url() === profileUrl;
}

async function hasMemberCookie(context: BrowserContext): Promise<boolean> {
  return (await context.cookies()).some((c) => c.name === "bwmember");
}

/** Leave username and password empty for manual login. */
export async function login(
  context: BrowserContext,
  page: Page,
  username: string | null,
  pass: string | null,
  errorOnCaptcha: boolean,
  rep: Reporter,
): Promise<void> {
  if (await validateLogin(page)) {
    rep.log("Reusing saved session");
    return;
  }
  await context.clearCookies();
  await page.goto(`https://${domain}/`);
  await page.evaluate("sendGa(1,'グローバルナビ','クリック','ヘッダログイン');").catch(() => {});
  await page.goto(`https://member.${domain}/app/03/webstore/cooperation?r=top%2F`);
  await page.waitForSelector("#mailAddress", { timeout: 10_000 });

  if (username || pass) {
    await page.waitForTimeout(2000);
    await page.locator("#mailAddress").pressSequentially(username ?? "");
    await page.locator("#password").pressSequentially(pass ?? "");
    if (await page.locator("#loginBtn").count()) {
      await page.locator("#loginBtn").click();
    } else {
      await page.locator("#recaptchaLoginBtn").click();
      const captcha = await page
        .waitForSelector(captchaFrame, { state: "visible", timeout: 2000 })
        .catch(() => null);
      if (captcha && errorOnCaptcha) throw new RequiresCaptcha();
    }
  } else {
    rep.log("Manual login required: log in in the browser window.");
  }

  const captchaVisible = await page.locator(captchaFrame).isVisible().catch(() => false);
  const timeout = captchaVisible || !(username || pass) ? 180_000 : 10_000;
  const start = Date.now();
  while (!(await hasMemberCookie(context))) {
    if (Date.now() - start > timeout) throw new Error("Cookies retrieval timeout");
    await page.waitForTimeout(100);
  }
}

export async function logout(page: Page): Promise<void> {
  await page.goto(profileUrl);
  await page.locator(".l-header__logout").click();
}
