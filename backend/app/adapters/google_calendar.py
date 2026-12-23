"""Google Calendar API v3 for Yaad (official API only, host pinned, no redirects).

OAuth scope https://www.googleapis.com/auth/calendar.events (create / change / delete events; no reading of other
calendars), with the same Google Cloud OAuth client as the Business Profile (token exchange / refresh =
adapters.google_business). Events go to the person's PRIMARY calendar:
  POST   https://www.googleapis.com/calendar/v3/calendars/primary/events            -> {id, ...}
  PATCH  .../calendars/primary/events/{eventId}                                      -> {id, ...}
  DELETE .../calendars/primary/events/{eventId}                                      -> 204 (404 / 410 = already gone)
All-day = start/end {"date"} with end the NEXT day (Google's end is exclusive); timed = {"dateTime", "timeZone"}.
"""

from datetime import date, datetime, timedelta
from urllib.parse import quote

from app.adapters.google_business import GoogleBusiness
from app.adapters.instagram.publishing import PublishError

SCOPE = "https://www.googleapis.com/auth/calendar.events"
# A business's booking calendar: HAIP makes its own calendar and can only touch that one.
APP_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.app.created"
CALENDARS = "https://www.googleapis.com/calendar/v3/calendars"
EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
DEFAULT_MINUTES = 60
FOOTER = "Added from Yaad"


def event_body(
    *, title: str, day: date, start_time: str | None, place: str, notes: str, people: list[dict], tz: str
) -> dict:
    """The Google event for a Yaad event. People go into the description by name (no invites are sent)."""
    lines = [notes.strip()] if notes.strip() else []
    names = [p["name"] + (f" ({p['role']})" if p.get("role") else "") for p in people if p.get("name")]
    if names:
        lines.append("People: " + ", ".join(names))
    lines.append(FOOTER)
    body = {"summary": title, "location": place or None, "description": "\n\n".join(lines)}
    if start_time:
        start = datetime.combine(day, datetime.strptime(start_time, "%H:%M").time())
        end = start + timedelta(minutes=DEFAULT_MINUTES)
        body["start"] = {"dateTime": start.isoformat(), "timeZone": tz}
        body["end"] = {"dateTime": end.isoformat(), "timeZone": tz}
    else:
        body["start"] = {"date": day.isoformat()}
        body["end"] = {"date": (day + timedelta(days=1)).isoformat()}
    return body


class GoogleCalendar(GoogleBusiness):
    """Same request/error handling as the Business Profile client, Calendar host only."""

    HOSTS = frozenset({"www.googleapis.com"})

    def insert(self, body: dict) -> str:
        return self._req("POST", EVENTS, json=body)["id"]

    def update(self, event_id: str, body: dict) -> None:
        self._req("PATCH", f"{EVENTS}/{event_id}", json=body)

    def delete(self, event_id: str) -> None:
        try:
            self._req("DELETE", f"{EVENTS}/{event_id}")
        except PublishError as exc:
            if getattr(exc, "status", None) not in (404, 410):  # already gone from Google = done
                raise

    def create_calendar(self, summary: str, tz: str) -> str:
        return self._req("POST", CALENDARS, json={"summary": summary, "timeZone": tz})["id"]

    def put_event(self, calendar_id: str, event_id: str, body: dict) -> None:
        """Insert with our own id; already there (409, also after a delete) = rewrite it."""
        url = f"{CALENDARS}/{quote(calendar_id, safe='')}/events"
        try:
            self._req("POST", url, json={**body, "id": event_id})
        except PublishError as exc:
            if getattr(exc, "status", None) != 409:
                raise
            self._req("PUT", f"{url}/{event_id}", json={**body, "status": "confirmed"})

    def delete_event(self, calendar_id: str, event_id: str) -> None:
        try:
            self._req("DELETE", f"{CALENDARS}/{quote(calendar_id, safe='')}/events/{event_id}")
        except PublishError as exc:
            if getattr(exc, "status", None) not in (404, 410):
                raise
