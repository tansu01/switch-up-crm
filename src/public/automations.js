(() => {
  const sample = {
    first_name: 'Jamie', last_name: 'Taylor', full_name: 'Jamie Taylor', appointment_type: 'session',
    appointment_date: '12 November 2026', appointment_time: '10:30 am', timezone: 'Brisbane time',
    location: 'Switch-Up clinic', meeting_link: 'https://example.com/meeting',
    cancel_link: 'https://example.com/cancel', reschedule_link: 'https://example.com/reschedule',
  };
  const basic = new Set([..."@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"]);
  const extended = new Set([...'^{}\\[~]|€']);
  const render = (value) => String(value || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/giu, (match, key) => Object.hasOwn(sample, key.toLowerCase()) ? sample[key.toLowerCase()] : match);
  const smsMetrics = (value) => {
    const characters = [...String(value || '')]; let encoding = 'GSM-7'; let units = 0;
    for (const character of characters) { if (basic.has(character)) units += 1; else if (extended.has(character)) units += 2; else { encoding = 'Unicode'; break; } }
    if (encoding === 'Unicode') units = characters.length;
    const single = encoding === 'GSM-7' ? 160 : 70; const multi = encoding === 'GSM-7' ? 153 : 67;
    return { characters: characters.length, encoding, segments: units === 0 ? 0 : units <= single ? 1 : Math.ceil(units / multi) };
  };
  const signature = () => document.querySelector('[data-email-signature]')?.value.trim() || '';
  const updateTemplate = (form) => {
    const subject = form.querySelector('[name="subject_template"]')?.value || '';
    const body = form.querySelector('[name="body_template"]')?.value || '';
    const content = [subject && `Subject: ${render(subject)}`, render(body), form.dataset.channel === 'email' && render(signature())].filter(Boolean).join('\n\n');
    form.querySelector('[data-preview] pre').textContent = content;
    const counter = form.querySelector('[data-sms-counter]');
    if (counter) { const metrics = smsMetrics(body); counter.textContent = `${metrics.characters} characters · ${metrics.encoding} · ${metrics.segments} ${metrics.segments === 1 ? 'segment' : 'segments'}${metrics.segments > 3 ? ' — shorten to three segments' : ''}`; counter.classList.toggle('over-limit', metrics.segments > 3); }
  };
  document.querySelectorAll('[data-template-form]').forEach((form) => { form.addEventListener('input', () => updateTemplate(form)); updateTemplate(form); });
  document.querySelector('[data-email-signature]')?.addEventListener('input', () => document.querySelectorAll('[data-template-form][data-channel="email"]').forEach(updateTemplate));
  document.querySelectorAll('[data-rule-form]').forEach((form) => {
    const trigger = form.querySelector('[data-trigger]'); const timing = form.querySelector('[data-timing]');
    const channel = form.querySelector('[data-channel]'); const template = form.querySelector('[data-template]');
    const refreshTiming = () => { const immediate = trigger.value !== 'before_appointment'; [...timing.options].forEach((option) => { option.hidden = immediate ? option.value !== '0' : option.value === '0'; }); if (immediate) timing.value = '0'; else if (timing.value === '0') timing.value = '-60'; const calendlyLocked = trigger.value === 'booking_captured'; form.querySelector('[data-rule-enabled]').disabled = calendlyLocked; form.querySelector('[data-calendly-lock]').hidden = !calendlyLocked; };
    const refreshTemplates = () => { [...template.options].forEach((option) => { option.hidden = option.dataset.channel !== channel.value; }); if (template.selectedOptions[0]?.hidden) template.value = [...template.options].find((option) => !option.hidden)?.value || ''; };
    trigger.addEventListener('change', refreshTiming); channel.addEventListener('change', refreshTemplates); refreshTiming(); refreshTemplates();
  });
})();
