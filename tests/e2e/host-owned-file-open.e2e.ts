/**
 * Host-owned formats (PDF, spreadsheet) opened from the plugin's explorer.
 *
 * DSH 0.4's workspace-files RPCs require an absolute `location.path`. The
 * plugin hands these files to the host's own document preview through a
 * `dsh-resource://file/session/<id>/<path>` address, so the address must keep
 * the absolute path. Before #1519 the address stripped the workspace root and
 * the viewer failed with "path must be an absolute path".
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc, sendFirstMessage } from './host.ts'

/** Build a tiny valid one-page PDF with a text object. */
function tinyPdf(): Buffer {
  const stream = 'BT /F1 18 Tf 30 100 Td (DSH 0.4 PDF preview) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf)
}

test('host-owned formats open from the explorer with an absolute DSH 0.4 address', async ({ page }) => {
  test.setTimeout(180_000)
  const folder = join(process.env.DSH_E2E_WORKSPACE ?? tmpdir(), `host-owned-${Date.now()}`)
  mkdirSync(folder, { recursive: true })
  try {
    writeFileSync(join(folder, 'sample.pdf'), tinyPdf())
    writeFileSync(join(folder, 'sample.csv'), 'name,value\nalpha,1\nbeta,2\n')

    const api = await createHostApi()
    try {
      const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: folder })
      await hostRpc(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
    }
    finally {
      await api.dispose()
    }

    await gotoPage(page)
    await expect(page.locator('#root > *')).not.toHaveCount(0, { timeout: 90_000 })
    const sidebar = page.locator('[data-dsh-better-sidebar]')
    await expect(sidebar).toBeAttached({ timeout: 90_000 })
    await dismissOnboarding(page)
    await sendFirstMessage(page)

    const pane = page.locator('[data-sidebar-right-panel]')
    await page.locator('[data-sidebar-right-expand]').first().click()
    await expect(pane).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-sidebar-right-guide]')).toBeVisible({ timeout: 30_000 })
    await page.locator('[data-sidebar-right-guide-entry="files"]').click()

    const pdfRow = pane.locator('[role="button"][title$="sample.pdf"]:visible')
    await expect(pdfRow, 'the seeded PDF appears in the explorer').toHaveCount(1, { timeout: 30_000 })
    await pdfRow.click({
      position: { x: 8, y: 8 },
    })
    await expect(
      pane.locator('[data-pdf-preview]'),
      'the host PDF viewer must render the file opened from the plugin explorer',
    ).toBeVisible({ timeout: 30_000 })
    await expect(
      pane.getByText('path must be an absolute path'),
      'the DSH 0.4 absolute-path rejection must not surface',
    ).toHaveCount(0)

    await pane.getByRole('tab', { name: /Files|文件/ }).first().click()
    const csvRow = pane.locator('[role="button"][title$="sample.csv"]:visible')
    await expect(csvRow, 'the seeded CSV appears in the explorer').toHaveCount(1, { timeout: 30_000 })
    await csvRow.click({
      position: { x: 8, y: 8 },
    })
    await expect(
      pane.locator('[data-excel-preview]'),
      'the host spreadsheet viewer must render the CSV opened from the plugin explorer',
    ).toBeVisible({ timeout: 30_000 })
    // Cell values are painted on a canvas; the polite live region names the
    // focused cell. Its content proves the sheet loaded data, not just chrome.
    await expect(
      pane.locator('[data-excel-preview] [role="alert"]').first(),
      'the loaded sheet must name its first cell',
    ).toContainText('name', { timeout: 30_000 })
    await expect(pane.getByText('path must be an absolute path')).toHaveCount(0)
  }
  finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
