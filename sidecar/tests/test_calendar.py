from datetime import date

import pytest
from open_fmcg_forecast.calendar_id import calendar_events, daily_event_pressure


def test_calendar_events_cover_lebaran_ramadan_nataru_payday() -> None:
    events = calendar_events(date(2026, 2, 1), date(2026, 3, 31))
    keys = {(event.ts.isoformat(), event.kind) for event in events}
    assert ("2026-02-18", "ramadan") in keys
    assert ("2026-03-20", "lebaran") in keys
    assert ("2026-02-25", "payday") in keys

    year_events = calendar_events(date(2026, 1, 1), date(2026, 12, 31))
    kinds = {event.kind for event in year_events}
    assert {"lebaran", "ramadan", "nataru", "payday"} <= kinds
    paydays = [event for event in year_events if event.kind == "payday"]
    assert len(paydays) == 12


def test_paydays_continue_after_lebaran_table_ends() -> None:
    year_events = calendar_events(date(2031, 1, 1), date(2031, 12, 31))
    paydays = [event for event in year_events if event.kind == "payday"]
    assert len(paydays) == 12
    assert not any(event.kind in {"lebaran", "ramadan"} for event in year_events)
    nataru = [event for event in year_events if event.kind == "nataru"]
    assert len(nataru) == 2


def test_calendar_events_validate_range() -> None:
    with pytest.raises(ValueError):
        calendar_events(date(2026, 1, 2), date(2026, 1, 1))


def test_event_pressure_pre_lebaran_positive_and_post_lebaran_negative() -> None:
    days = [date(2026, 3, 2), date(2026, 3, 24), date(2026, 6, 15)]
    pressure = daily_event_pressure(days)
    assert pressure[0] > 0
    assert pressure[1] < 0
    assert pressure[2] == pytest.approx(0.0, abs=1e-6)


def test_pressure_includes_upcoming_new_year_in_late_december() -> None:
    pressure = daily_event_pressure([date(2026, 12, 30), date(2026, 7, 1)])
    assert pressure[0] > 0.25
    assert pressure[1] == pytest.approx(0.0, abs=1e-6)
