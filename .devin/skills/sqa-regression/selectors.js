async page => page.evaluate(() => {
  const controls = document.querySelectorAll('button,input,select,textarea,a[href],[role],[data-testid]');
  const result = [];
  for (const el of controls) {
    if (!el.checkVisibility({visibilityProperty:true}) || !el.getClientRects().length) continue;
    for (const key of ['id', 'data-testid', 'formcontrolname', 'name']) {
      const value = el.getAttribute(key);
      if (!value || !/^[a-z][\w-]{0,63}$/i.test(value) || /\d{4}|^ng-|^mat-/i.test(value)) continue;
      const css = `[${key}="${value}"]`;
      if (document.querySelectorAll(css).length !== 1) continue;
      result.push({tag:el.localName, css});
      break;
    }
  }
  return result;
})
