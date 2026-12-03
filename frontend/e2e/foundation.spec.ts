import { expect, test, type Page } from '@playwright/test'

async function signIn(page: Page, person: string) {
  await page.goto('/')
  await page.getByRole('button', { name: new RegExp(person) }).click()
  await expect(page.getByRole('navigation')).toBeVisible()
  // Start every test in Bosnian, whatever the last run left on the account.
  const bosnian = page.getByRole('button', { name: 'Bosanski' })
  if (await bosnian.getAttribute('aria-pressed') === 'false') {
    const saved = page.waitForResponse('**/api/auth/me/language')
    await bosnian.click()
    await saved
  }
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

test('an employee signs in, sees only their pages and signs out', async ({ page }) => {
  await signIn(page, 'Dev Zaposleni')
  await expect(page.getByRole('heading', { name: 'Radno vrijeme' })).toBeVisible()
  await expect(page.getByRole('link')).toHaveCount(5)
  await expectNoSidewaysScroll(page)

  await page.getByRole('link', { name: 'Odmor' }).click()
  await expect(page).toHaveURL(/\/vacation$/)
  await expect(page.getByRole('heading', { name: 'Odmor' })).toBeVisible()

  await page.getByRole('button', { name: 'Odjava' }).click()
  await expect(page.getByRole('heading', { name: 'Prijava' })).toBeVisible()
  await expectNoSidewaysScroll(page)

  // Going back does not open the app again.
  await page.goto('/hours')
  await expect(page.getByRole('heading', { name: 'Prijava' })).toBeVisible()
})

test('an admin sees every page', async ({ page }) => {
  await signIn(page, 'Dev Admin')
  await expect(page.getByRole('link')).toHaveCount(8)
  for (const [link, heading] of [['Zahtjevi', 'Zahtjevi'], ['Zadaci', 'Zadaci'], ['Postavke', 'Postavke']]) {
    await page.getByRole('link', { name: link }).click()
    await expect(page.getByRole('heading', { name: heading })).toBeVisible()
  }
  await expectNoSidewaysScroll(page)
})

test('an employee cannot reach admin pages or admin data', async ({ page }) => {
  await signIn(page, 'Dev Zaposleni')
  await page.goto('/settings')
  await expect(page.getByText('Ovu stranicu može otvoriti samo admin.')).toBeVisible()
  expect((await page.request.get('/api/admin/users')).status()).toBe(403)
})

test('the language stays after a reload', async ({ page }) => {
  await signIn(page, 'Dev Zaposleni')
  const saved = page.waitForResponse('**/api/auth/me/language')
  await page.getByRole('button', { name: 'English' }).click()
  expect((await saved).status()).toBe(200)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Working hours' })).toBeVisible()
})

test('the session cookie cannot be read by scripts', async ({ page, context }) => {
  await signIn(page, 'Dev Zaposleni')
  const cookie = (await context.cookies()).find((c) => c.name === 'xarp.session')
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax' })
  expect(await page.evaluate(() => document.cookie)).not.toContain('xarp.session')
})
