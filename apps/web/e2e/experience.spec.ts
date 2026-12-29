import { test, expect } from '@playwright/test';

const json = (value: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(value),
});

test('public library has indexable metadata, secure headers and no horizontal overflow', async ({ page }) => {
  await page.route('**/api/v1/library/categories', (route) => route.fulfill(json([])));
  const response = await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'کتابخانه‌ی عمومی' })).toBeVisible();
  await expect(page).toHaveTitle(/کتابخانه عمومی اسناد/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /index/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'http://127.0.0.1:3000/library');
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'http://127.0.0.1:3000/library');
  expect(response?.headers()['x-content-type-options']).toBe('nosniff');
  expect(response?.headers()['x-frame-options']).toBe('DENY');
  expect(response?.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(response?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  await expect(page.getByText('هنوز دسته‌ای در کتابخانه تعریف نشده است.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test('authenticated shell exposes keyboard skip navigation and an escapable mobile drawer', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('filehub:theme', 'dark'));
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({
    status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }),
  }));
  await page.route('**/api/v1/auth/login', (route) => route.fulfill(json({
    user: { id: 'user-1', role: 'user', email: 'person@example.test', firstName: 'Ava', lastName: 'Example', status: 'active', quotaBytes: '1048576', maxFiles: 100, mustChangePassword: false },
    usage: { usedBytes: '0', reservedBytes: '0', fileCount: 0, reservedFiles: 0 },
    csrfToken: 'test-csrf-token',
  })));
  await page.route('**/api/v1/folders', (route) => route.fulfill(json({ folder: null, breadcrumb: [], folders: [], files: [] })));
  await page.goto('/');
  await page.getByLabel('ایمیل سازمانی').fill('person@example.test');
  await page.getByLabel('گذرواژه').fill('a-strong-test-password');
  await page.getByRole('button', { name: 'ورود' }).click();

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const skip = page.getByRole('link', { name: 'پرش به محتوای اصلی' });
  await expect(skip).toHaveAttribute('href', '#main-content');
  await skip.focus();
  await expect(skip).toBeFocused();
  // The focused skip link overlays the page; move keyboard focus before pointer interaction.
  await page.keyboard.press('Tab');

  const menu = page.getByRole('button', { name: 'باز کردن منو' });
  if (!(await menu.isVisible())) test.skip(true, 'The navigation drawer is only available at mobile breakpoints.');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#primary-navigation a').first()).toBeFocused();
  await expect(page.getByRole('button', { name: 'بستن منو' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
});

test('authenticated application is marked private for search engines', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({
    status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'unauthorized' }),
  }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ورود به حساب' })).toBeVisible();
  await expect(page.getByLabel('گذرواژه')).toHaveAttribute('type', 'password');
  await expect(page.locator('.reveal-toggle')).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});
