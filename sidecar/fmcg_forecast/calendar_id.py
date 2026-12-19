from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

LEBARAN_DATES: tuple[date, ...] = (
    date(2016, 7, 6),
    date(2017, 6, 25),
    date(2018, 6, 15),
    date(2019, 6, 5),
    date(2020, 5, 24),
    date(2021, 5, 13),
    date(2022, 5, 2),
    date(2023, 4, 22),
    date(2024, 4, 10),
    date(2025, 3, 31),
    date(2026, 3, 20),
    date(2027, 3, 10),
    date(2028, 2, 27),
    date(2029, 2, 14),
    date(2030, 2, 4),
)

RAMADAN_OFFSET_DAYS = 30


@dataclass(frozen=True)
class CalendarEvent:
    ts: date
    kind: str
    label: str


def ramadan_start(lebaran: date) -> date:
    return lebaran - timedelta(days=RAMADAN_OFFSET_DAYS)


def calendar_events(start: date, end: date) -> list[CalendarEvent]:
    if end < start:
        raise ValueError("end must not be before start")
    by_key: dict[tuple[date, str], CalendarEvent] = {}

    def add(ts: date, kind: str, label: str) -> None:
        if start <= ts <= end:
            by_key[(ts, kind)] = CalendarEvent(ts, kind, label)

    for year in range(start.year - 1, end.year + 2):
        add(date(year, 1, 1), "nataru", "Tahun Baru")
        add(date(year, 12, 25), "nataru", "Natal")
        month = 1
        while month <= 12:
            add(date(year, month, 25), "payday", "Tanggal gajian")
            month += 1

    # The Lebaran/Ramadan table is approximate and intentionally limited to 2016–2030.
    for lebaran in LEBARAN_DATES:
        add(lebaran, "lebaran", "Idul Fitri")
        add(ramadan_start(lebaran), "ramadan", "Awal Ramadan")

    return sorted(by_key.values(), key=lambda event: (event.ts, event.kind))


def _gauss(x: float, center: float, width: float) -> float:
    z = (x - center) / width
    return float(2.718281828459045 ** (-0.5 * z * z))


def daily_event_pressure(days: list[date]) -> list[float]:
    pressure: list[float] = []
    for day in days:
        value = 0.0
        for lebaran in LEBARAN_DATES:
            delta = (day - lebaran).days
            if abs(delta) > 60:
                continue
            pre = _gauss(delta, -18.0, 8.0)
            during = _gauss(delta, -5.0, 5.0) * 0.5
            post = _gauss(delta, 4.0, 3.0) * -0.55
            value += pre + during + post
        for year in (day.year - 1, day.year, day.year + 1):
            new_year_delta = (day - date(year, 1, 1)).days
            natal_delta = (day - date(year, 12, 25)).days
            if abs(new_year_delta) <= 30:
                value += _gauss(float(new_year_delta), 0.0, 5.0) * 0.55
            if abs(natal_delta) <= 30:
                value += _gauss(float(natal_delta), 0.0, 5.0) * 0.45
        pressure.append(value)
    return pressure
