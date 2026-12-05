const fields = [
  { key: 'partner', label: 'Name or organization', max: 160 },
  // Keep legacy fields readable in CSV and accept forms opened before the update.
  { key: 'email', label: 'Follow-up email', max: 254 },
  { key: 'activity', label: 'Activity or contribution', max: 2000 },
  { key: 'attendance', label: 'Attendance', max: 2000 },
  { key: 'success', label: 'Success rating (1–5)', options: ['1', '2', '3', '4', '5', 'na'] },
  { key: 'feedback', label: 'Feedback and community outcomes', max: 2000 },
  { key: 'interest', label: 'Interest in 2027', options: ['Yes', 'Maybe', 'No'] },
  { key: 'nextYear', label: 'Plans for 2027', max: 1000 },
  { key: 'documentation', label: 'Documentation and permissions', max: 2000 },
  { key: 'impact', label: 'Visitor activity and partner contributions', max: 2000 },
  { key: 'planChanges', label: 'Changes to plans', max: 2000 },
];

const maxBodyBytes = 128 * 1024;

export async function submitPartnerSurvey(request, store, digest, json) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return json({ error: 'Please submit the survey from the festival website.' }, 403);
  }

  const type = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') {
    return json({ error: 'Please submit the survey from the festival website.' }, 415);
  }
  if (!request.body || Number(request.headers.get('Content-Length')) > maxBodyBytes) {
    return json({ error: 'This response is too long. Please shorten your answers and try again.' }, 413);
  }

  try {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let raw = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) {
        await reader.cancel();
        return json({ error: 'This response is too long. Please shorten your answers and try again.' }, 413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    const form = new URLSearchParams(raw + decoder.decode());
    const answers = {};
    if (form.get('website')) return json({ error: 'Please leave the website field blank.' }, 400);

    for (const { key, label, max, options } of fields) {
      const answer = (form.get(key) || '').trim();
      if (answer && options && !options.includes(answer)) {
        return json({ error: 'Please choose a valid option for ' + label + '.' }, 400);
      }
      if (max && answer.length > max) {
        return json({ error: label + ' must be ' + max + ' characters or fewer.' }, 400);
      }
      answers[key] = answer;
    }
    if (answers.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answers.email)) {
      return json({ error: 'Please enter a valid follow-up email or leave it blank.' }, 400);
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const ipHash = await digest(ip + new Date().toISOString().slice(0, 10));
    const id = await digest(JSON.stringify(answers));
    const saved = await store.fetch('https://rsvp.internal/partner-survey', {
      method: 'POST',
      body: JSON.stringify({ id, answers, ipHash }),
    });
    if (!saved.ok || request.headers.get('Accept')?.includes('application/json')) return saved;
    return Response.redirect(new URL('/partner-survey/thanks/', request.url), 303);
  } catch {
    return json({ error: 'We couldn’t save your response. Please try again or email Luke@AstroTours.org.' }, 503);
  }
}

export async function partnerSurveyStorage(request, sql, allowSubmission, json) {
  sql.exec('CREATE TABLE IF NOT EXISTS partner_survey (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, answers TEXT NOT NULL)');
  if (request.method === 'GET') {
    const rows = sql.exec('SELECT created_at, answers FROM partner_survey ORDER BY created_at DESC').toArray();
    const csv = [
      ['Submitted UTC', ...fields.map(field => field.label)],
      ...rows.map(({ created_at, answers }) => {
        const data = JSON.parse(answers);
        return [created_at, ...fields.map(({ key }) => data[key] || '')];
      }),
    ].map(row => row.map(csvCell).join(',')).join('\r\n');
    return new Response('\uFEFF' + csv + '\r\n', {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="breck-sky-fest-partner-survey-2026.csv"',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const { id, answers, ipHash } = await request.json();
  if (sql.exec('SELECT 1 FROM partner_survey WHERE id = ?', id).toArray().length) {
    return json({ saved: true });
  }
  if (!allowSubmission(ipHash)) {
    return json({ error: 'Too many submissions. Please try again later.' }, 429);
  }
  sql.exec('INSERT INTO partner_survey (id, created_at, answers) VALUES (?, ?, ?)',
    id, new Date().toISOString(), JSON.stringify(answers));
  return json({ saved: true }, 201);
}

function csvCell(value) {
  const text = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}
