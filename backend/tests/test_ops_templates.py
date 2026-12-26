"""The ops WhatsApp template pack (app/services/ops_templates.py) is submitted to Meta for every tenant; a malformed template is
rejected there and alerts fall back to push. These checks catch the mistakes Meta rejects (or that break the button payloads)
before a tenant ever submits."""

import re

import pytest

from app.services import ops_templates
from app.services.ops_templates import ACK_INDEX, DECLINE_INDEX, PACK


@pytest.mark.parametrize("name", sorted(PACK))
def test_name_is_versioned_and_meta_safe(name):
    # A wording change ships as a new name (_v2), never an edit of an approved template; Meta allows lowercase + underscores.
    assert re.fullmatch(r"[a-z0-9_]+_v\d+", name), name


@pytest.mark.parametrize("name", sorted(PACK))
def test_utility_category(name):
    # Marketing-sounding templates get re-categorised (and billed) as marketing; ops alerts must stay utility.
    assert PACK[name]["category"] == "UTILITY"


@pytest.mark.parametrize("name", sorted(PACK))
def test_body_variables_are_sequential_and_match_the_example(name):
    body = next(c for c in PACK[name]["components"] if c["type"] == "BODY")
    numbers = [int(n) for n in re.findall(r"\{\{(\d+)\}\}", body["text"])]
    assert numbers == list(range(1, len(numbers) + 1)), "Meta needs {{1}}..{{n}} in order, no gaps"
    examples = body["example"]["body_text"]
    assert len(examples) == 1 and len(examples[0]) == len(numbers), "one example value per variable"
    assert all(isinstance(v, str) and v for v in examples[0])


ALERTS = sorted(n for n in PACK if any(c["type"] == "BUTTONS" for c in PACK[n]["components"]))


def test_alert_templates_have_buttons_and_trip_templates_do_not():
    assert ALERTS == ["ops_alert_v1", "ops_escalation_v1"]


@pytest.mark.parametrize("name", ALERTS)
def test_ack_and_decline_buttons_sit_where_the_sender_expects(name):
    buttons = next(c for c in PACK[name]["components"] if c["type"] == "BUTTONS")["buttons"]
    assert all(b["type"] == "QUICK_REPLY" for b in buttons)
    assert buttons[ACK_INDEX]["text"] == "Acknowledge"
    assert buttons[DECLINE_INDEX]["text"] == "Can't take it"
    assert all(len(b["text"]) <= 25 for b in buttons), "Meta caps quick-reply button text at 25 characters"


def test_alert_and_escalation_share_one_variable_order():
    # The sender fills both templates with the same five values; a reordered body would put the wrong value in each slot.
    def slots(name):
        body = next(c for c in PACK[name]["components"] if c["type"] == "BODY")
        return len(re.findall(r"\{\{\d+\}\}", body["text"]))

    assert slots("ops_alert_v1") == slots("ops_escalation_v1") == 5
    assert ops_templates.__doc__ and "{{5}}" in ops_templates.__doc__


# ── The guest app's templates (sign-in code, private link, request update) ──────


GUEST = ops_templates.guest_pack("https://www.example.com/")


@pytest.mark.parametrize("name", sorted(GUEST))
def test_guest_templates_pass_our_own_checks_and_name_no_business(name):
    from app.services.wa_template_service import validate_components

    assert re.fullmatch(r"haip_[a-z0-9_]+_v\d+", name)
    assert validate_components(GUEST[name]["components"]) == []
    assert "ratha" not in str(GUEST[name]).lower()


def test_only_the_code_is_an_authentication_template_and_links_open_this_server():
    assert {n: t["category"] for n, t in GUEST.items()} == {
        "haip_sign_in_code_v1": "AUTHENTICATION",
        "haip_trip_link_v1": "UTILITY",
        "haip_request_update_v1": "UTILITY",
    }
    for name in ("haip_trip_link_v1", "haip_request_update_v1"):
        button = next(c for c in GUEST[name]["components"] if c["type"] == "BUTTONS")["buttons"][0]
        assert button["url"] == "https://www.example.com/r/app/{{1}}"
        test_body = next(c for c in GUEST[name]["components"] if c["type"] == "BODY")
        numbers = [int(n) for n in re.findall(r"\{\{(\d+)\}\}", test_body["text"])]
        assert numbers == [1, 2, 3] and len(test_body["example"]["body_text"][0]) == 3


def test_a_code_button_never_sits_on_an_ordinary_template():
    from app.services.wa_template_service import validate_components

    body = {"type": "BODY", "text": "Hello"}
    code = {"type": "BUTTONS", "buttons": [{"type": "OTP", "otp_type": "COPY_CODE", "text": "Copy code"}]}
    assert validate_components([body, code])
