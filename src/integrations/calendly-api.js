const API_ORIGIN = 'https://api.calendly.com';

class CalendlyApiError extends Error {
  constructor(message, status, details = null) {
    super(message);
    this.name = 'CalendlyApiError';
    this.status = status;
    this.details = details;
  }
}

function safeUrl(value) {
  const url = new URL(value, API_ORIGIN);
  if (url.origin !== API_ORIGIN) throw new Error('Calendly API returned an unexpected URL origin.');
  return url;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

class CalendlyApi {
  constructor(token, { fetchImpl = global.fetch, maxAttempts = 4 } = {}) {
    if (!token) throw new Error('Calendly token is required.');
    this.token = token;
    this.fetch = fetchImpl;
    this.maxAttempts = maxAttempts;
  }

  async request(value) {
    const url = safeUrl(value);
    let lastError;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      try {
        const response = await this.fetch(url, {
          headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(20000),
        });
        const body = await response.json().catch(() => ({}));
        if (response.ok) return body;
        const message = body.message || body.title || `Calendly API request failed (${response.status}).`;
        const error = new CalendlyApiError(message, response.status, {
          requiredScopes: body.required_scopes || [],
        });
        if (![429, 500, 502, 503, 504].includes(response.status) || attempt === this.maxAttempts) throw error;
        lastError = error;
        const retryAfter = Number(response.headers.get('retry-after') || 0);
        await delay(Math.min(5000, Math.max(retryAfter * 1000, attempt * 500)));
      } catch (error) {
        lastError = error;
        if (error instanceof CalendlyApiError || attempt === this.maxAttempts) throw error;
        await delay(attempt * 500);
      }
    }
    throw lastError;
  }

  async paginate(path, parameters = {}) {
    const collection = [];
    let url = safeUrl(path);
    for (const [key, value] of Object.entries(parameters)) {
      if (value !== null && value !== undefined && value !== '') url.searchParams.set(key, String(value));
    }
    url.searchParams.set('count', '100');
    while (url) {
      const body = await this.request(url);
      collection.push(...(body.collection || []));
      url = body.pagination?.next_page ? safeUrl(body.pagination.next_page) : null;
    }
    return collection;
  }

  async currentUser() {
    return (await this.request('/users/me')).resource;
  }

  async eventTypes(userUri) {
    return this.paginate('/event_types', { user: userUri, active: true });
  }

  async scheduledEvents({ userUri, status, minStartTime, maxStartTime }) {
    return this.paginate('/scheduled_events', {
      user: userUri,
      status,
      min_start_time: minStartTime,
      max_start_time: maxStartTime,
      sort: 'start_time:asc',
    });
  }

  async invitees(eventUri) {
    const uuid = safeUrl(eventUri).pathname.split('/').filter(Boolean).pop();
    return this.paginate(`/scheduled_events/${encodeURIComponent(uuid)}/invitees`);
  }

  async scheduledEvent(eventUri) {
    const uuid = safeUrl(eventUri).pathname.split('/').filter(Boolean).pop();
    return (await this.request(`/scheduled_events/${encodeURIComponent(uuid)}`)).resource;
  }

  async invitee(inviteeUri) {
    const parts = safeUrl(inviteeUri).pathname.split('/').filter(Boolean);
    const eventIndex = parts.indexOf('scheduled_events');
    const inviteeIndex = parts.indexOf('invitees');
    if (eventIndex < 0 || inviteeIndex < 0) throw new Error('Invalid Calendly invitee URI.');
    return (await this.request(`/scheduled_events/${encodeURIComponent(parts[eventIndex + 1])}/invitees/${encodeURIComponent(parts[inviteeIndex + 1])}`)).resource;
  }
}

module.exports = { CalendlyApi, CalendlyApiError, safeUrl };
