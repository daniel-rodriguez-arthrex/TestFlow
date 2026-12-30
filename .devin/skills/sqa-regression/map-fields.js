async page => {
  const url = new URL(page.url());
  if (url.origin !== 'https://arthrex.atlassian.net' ||
      !url.pathname.startsWith('/secure/BulkCreateFieldMapping')) {
    throw Error('Expected Jira bulk field mapping');
  }
  const fields = {
    Assignee: 'Assignee', Automation: "Don't map this field",
    'Component/s': 'Components', Description: 'Description',
    'Fix Version': 'Fix versions', 'Issue Type': 'Issue Type', Labels: 'Labels',
    'Link Tests': 'Link "Test"', Priority: 'Priority', Reporter: 'Reporter',
    Summary: 'Summary', 'Test Type': 'Test Type'
  };
  const rows = page.locator('tr:has(.column-name)');
  if (await rows.count() !== Object.keys(fields).length) throw Error('Unexpected CSV columns');
  const preview = {};
  for (const [column, label] of Object.entries(fields)) {
    const row = rows.filter({has: page.locator('.column-name').and(page.getByText(column, {exact:true}))});
    if (await row.count() !== 1) throw Error(`Missing or duplicate ${column}`);
    const input = row.locator('input.aui-ss-field');
    if (await input.inputValue() !== label) {
      await input.fill(label);
      await page.waitForTimeout(350);
      await input.press('Enter');
    }
    const selected = await row.locator('select').evaluate(e => e.selectedOptions[0]?.text);
    if (selected !== label) throw Error(`Check ${column}: ${selected}`);
    preview[column] = await row.locator('.sample-value').innerText();
  }
  return preview;
}
