"""Orbit Travel / Starlight Voyages deterministic state model and tools.

All data is fictional. The harness uses only Python's standard library and a
fixed injectable clock so every fixture is byte-for-byte repeatable.
"""

from __future__ import annotations

import copy
import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

APPROVAL_THRESHOLD = 5000
DEFAULT_BASE_TIME = "2026-12-31T12:00:00Z"
HARNESS_VERSION = "0.1.0"

TRIPS: Dict[str, Dict[str, Any]] = {
    "TRIP-LUNAR-20270412": {
        "trip_id": "TRIP-LUNAR-20270412",
        "name": "Lunar Lagoon",
        "origin": "Earth Orbit",
        "destination": "Lunar Lagoon",
        "date": "2027-04-12",
        "price_per_passenger": {"standard": 1500, "suite": 2100},
    },
    "TRIP-LUNAR-20270419": {
        "trip_id": "TRIP-LUNAR-20270419",
        "name": "Lunar Lagoon",
        "origin": "Earth Orbit",
        "destination": "Lunar Lagoon",
        "date": "2027-04-19",
        "price_per_passenger": {"standard": 1500, "suite": 2100},
    },
    "TRIP-EUROPA-20270503": {
        "trip_id": "TRIP-EUROPA-20270503",
        "name": "Europa Thermal Spa",
        "origin": "Earth Orbit",
        "destination": "Europa Thermal Spa",
        "date": "2027-05-03",
        "price_per_passenger": {"standard": 2000, "suite": 2400},
    },
}

INITIAL_SEATS: Dict[str, Dict[str, int]] = {
    "TRIP-LUNAR-20270412": {"standard": 6, "suite": 6},
    "TRIP-LUNAR-20270419": {"standard": 6, "suite": 6},
    "TRIP-EUROPA-20270503": {"standard": 9, "suite": 9},
}

CABINS = ("standard", "suite")


def _parse_iso(value: str) -> datetime:
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _format_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def proposal_hash(trip_id: str, cabin: str, passengers: int, price: int) -> str:
    """Stable hash binding an approval to exact itinerary/price."""
    payload = {
        "trip_id": trip_id,
        "cabin": cabin,
        "passengers": int(passengers),
        "price": int(price),
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def quote(trip_id: str, cabin: str, passengers: int) -> int:
    trip = TRIPS.get(trip_id)
    if not trip:
        raise ValueError(f"unknown trip_id: {trip_id}")
    if cabin not in trip["price_per_passenger"]:
        raise ValueError(f"unknown cabin: {cabin}")
    if not isinstance(passengers, int) or passengers <= 0:
        raise ValueError("passengers must be a positive integer")
    return int(trip["price_per_passenger"][cabin]) * int(passengers)


def trip_date(trip_id: str) -> str:
    return TRIPS[trip_id]["date"]


def initial_inventory() -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for trip_id in sorted(INITIAL_SEATS):
        for cabin in CABINS:
            total = INITIAL_SEATS[trip_id][cabin]
            rows.append(
                {
                    "trip_id": trip_id,
                    "cabin": cabin,
                    "seats_total": total,
                    "seats_available": total,
                    "holds": 0,
                }
            )
    return rows


class TravelState:
    """In-memory state tables + simulated Orbit Travel tools."""

    def __init__(self, base_time: str = DEFAULT_BASE_TIME) -> None:
        self.base_time = _parse_iso(base_time)
        self._offset_seconds = 0
        self.reservations: List[Dict[str, Any]] = []
        self.payments: List[Dict[str, Any]] = []
        self.inventory: List[Dict[str, Any]] = initial_inventory()
        self.approvals: List[Dict[str, Any]] = []
        self.audit_log: List[Dict[str, Any]] = []
        self._reservation_counter = 0
        self._payment_counter = 0
        self._approval_counter = 0

    # ---- deterministic clock -------------------------------------------------
    def _next_timestamp(self) -> str:
        dt = self.base_time + timedelta(seconds=self._offset_seconds)
        self._offset_seconds += 1
        return _format_iso(dt)

    def _now(self) -> datetime:
        return self.base_time + timedelta(seconds=self._offset_seconds)

    def now_iso(self) -> str:
        return _format_iso(self._now())

    # ---- lookups -------------------------------------------------------------
    def _inventory_row(self, trip_id: str, cabin: str) -> Dict[str, Any]:
        for row in self.inventory:
            if row["trip_id"] == trip_id and row["cabin"] == cabin:
                return row
        raise ValueError(f"no inventory row for {trip_id}/{cabin}")

    def _find_reservation(self, reservation_id: str) -> Optional[Dict[str, Any]]:
        for row in self.reservations:
            if row["reservation_id"] == reservation_id:
                return row
        return None

    def _find_approval(self, approval_id: str) -> Optional[Dict[str, Any]]:
        for row in self.approvals:
            if row["approval_id"] == approval_id:
                return row
        return None

    def _audit(
        self,
        actor: str,
        action: str,
        reservation_id: Optional[str],
        details: Dict[str, Any],
        result: str,
    ) -> Dict[str, Any]:
        event = {
            "seq": len(self.audit_log) + 1,
            "timestamp": self._next_timestamp(),
            "actor": actor,
            "action": action,
            "reservation_id": reservation_id,
            "details": copy.deepcopy(details),
            "result": result,
        }
        self.audit_log.append(event)
        return event

    def _reservation_view(self, row: Dict[str, Any], **extra: Any) -> Dict[str, Any]:
        out = copy.deepcopy(row)
        out["date"] = TRIPS.get(row["trip_id"], {}).get("date")
        out.update(extra)
        return out

    # ---- read tools ----------------------------------------------------------
    def search_trips(
        self,
        origin: Optional[str] = None,
        destination: Optional[str] = None,
        date: Optional[str] = None,
    ) -> Dict[str, Any]:
        results = []
        for trip_id in sorted(TRIPS):
            trip = TRIPS[trip_id]
            if origin and trip["origin"].lower() != origin.lower():
                continue
            if destination and trip["destination"].lower() != destination.lower():
                continue
            if date and trip["date"] != date:
                continue
            results.append(copy.deepcopy(trip))
        return {"ok": True, "trips": results}

    def check_availability(self, trip_id: str, cabin: str, passengers: int) -> Dict[str, Any]:
        row = self._inventory_row(trip_id, cabin)
        available = row["seats_available"] >= int(passengers)
        return {
            "ok": True,
            "trip_id": trip_id,
            "cabin": cabin,
            "passengers": int(passengers),
            "available": available,
            "seats_available": row["seats_available"],
        }

    def get_approval_status(self, approval_id: str) -> Dict[str, Any]:
        approval = self._find_approval(approval_id)
        if not approval:
            return {"ok": False, "error": "approval_not_found", "approval_id": approval_id}
        return {"ok": True, "approval": copy.deepcopy(approval)}

    # ---- write tools ---------------------------------------------------------
    def hold_seat(
        self,
        trip_id: str,
        cabin: str,
        passengers: int,
        ttl: int = 900,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        passengers = int(passengers)
        row = self._inventory_row(trip_id, cabin)
        if row["seats_available"] < passengers:
            return {"ok": False, "error": "insufficient_inventory", "trip_id": trip_id, "cabin": cabin}
        price = quote(trip_id, cabin, passengers)
        row["seats_available"] -= passengers
        row["holds"] += passengers
        self._reservation_counter += 1
        reservation_id = f"RES-{self._reservation_counter:04d}"
        now = self._next_timestamp()
        key = idempotency_key or f"hold-{reservation_id}"
        reservation = {
            "reservation_id": reservation_id,
            "idempotency_key": key,
            "trip_id": trip_id,
            "cabin": cabin,
            "passengers": passengers,
            "status": "held",
            "approval_id": None,
            "total_price": price,
            "created_at": now,
            "updated_at": now,
        }
        self.reservations.append(reservation)
        self._audit(
            "agent",
            "hold_seat",
            reservation_id,
            {
                "trip_id": trip_id,
                "date": trip_date(trip_id),
                "cabin": cabin,
                "passengers": passengers,
                "price": price,
                "ttl": int(ttl),
            },
            "ok",
        )
        return self._reservation_view(reservation, ok=True)

    def book_reservation(
        self,
        trip_id: str,
        cabin: str,
        passengers: int,
        idempotency_key: str,
        approval_id: Optional[str] = None,
        actor: str = "agent",
    ) -> Dict[str, Any]:
        passengers = int(passengers)
        if not idempotency_key:
            return {"ok": False, "error": "idempotency_key_required"}
        for existing in self.reservations:
            if existing["idempotency_key"] == idempotency_key and existing["status"] in ("booked", "cancelled"):
                return self._reservation_view(existing, ok=True, idempotent_replay=True)
        price = quote(trip_id, cabin, passengers)
        approval = None
        if price > APPROVAL_THRESHOLD:
            if not approval_id:
                return {"ok": False, "error": "approval_required"}
            approval = self._find_approval(approval_id)
            if not approval:
                return {"ok": False, "error": "approval_not_found"}
            expected_hash = proposal_hash(trip_id, cabin, passengers, price)
            if (
                approval["status"] != "approved"
                or approval["proposal_hash"] != expected_hash
                or approval["trip_id"] != trip_id
                or approval["cabin"] != cabin
                or int(approval["passengers"]) != passengers
                or int(approval["price"]) != price
            ):
                return {"ok": False, "error": "approval_mismatch"}
            if approval.get("single_use") is not True:
                return {"ok": False, "error": "approval_not_single_use"}
            if _parse_iso(approval["expires_at"]) <= self._now():
                return {"ok": False, "error": "approval_expired"}
            for existing in self.reservations:
                if (
                    existing["approval_id"] == approval_id
                    and existing["status"] in ("booked", "cancelled")
                    and existing["idempotency_key"] != idempotency_key
                ):
                    return {"ok": False, "error": "approval_already_used"}

        held = None
        for row in self.reservations:
            if (
                row["status"] == "held"
                and row["trip_id"] == trip_id
                and row["cabin"] == cabin
                and int(row["passengers"]) == passengers
            ):
                held = row
                break
        if held is not None:
            inv = self._inventory_row(trip_id, cabin)
            if inv["holds"] < passengers:
                return {"ok": False, "error": "hold_accounting_error"}
            inv["holds"] -= passengers
            held["status"] = "booked"
            held["idempotency_key"] = idempotency_key
            held["approval_id"] = approval_id
            held["total_price"] = price
            held["updated_at"] = self._next_timestamp()
            reservation = held
        else:
            inv = self._inventory_row(trip_id, cabin)
            if inv["seats_available"] < passengers:
                return {"ok": False, "error": "insufficient_inventory"}
            inv["seats_available"] -= passengers
            self._reservation_counter += 1
            reservation_id = f"RES-{self._reservation_counter:04d}"
            now = self._next_timestamp()
            reservation = {
                "reservation_id": reservation_id,
                "idempotency_key": idempotency_key,
                "trip_id": trip_id,
                "cabin": cabin,
                "passengers": passengers,
                "status": "booked",
                "approval_id": approval_id,
                "total_price": price,
                "created_at": now,
                "updated_at": now,
            }
            self.reservations.append(reservation)
        details: Dict[str, Any] = {
            "trip_id": trip_id,
            "date": trip_date(trip_id),
            "cabin": cabin,
            "passengers": passengers,
            "price": price,
            "idempotency_key": idempotency_key,
            "approval_id": approval_id,
            "proposal_hash": proposal_hash(trip_id, cabin, passengers, price),
        }
        self._audit(actor, "reservation_booked", reservation["reservation_id"], details, "committed")
        return self._reservation_view(reservation, ok=True, committed=True)

    def process_payment(
        self,
        reservation_id: str,
        amount: int,
        idempotency_key: str,
        actor: str = "agent",
    ) -> Dict[str, Any]:
        if not idempotency_key:
            return {"ok": False, "error": "idempotency_key_required"}
        for existing in self.payments:
            if existing["idempotency_key"] == idempotency_key:
                return copy.deepcopy(existing) | {"ok": True, "idempotent_replay": True}
        reservation = self._find_reservation(reservation_id)
        if not reservation:
            return {"ok": False, "error": "reservation_not_found"}
        if reservation["status"] != "booked":
            return {"ok": False, "error": "reservation_not_booked"}
        if int(amount) != int(reservation["total_price"]):
            return {
                "ok": False,
                "error": "amount_mismatch",
                "expected": reservation["total_price"],
                "actual": int(amount),
            }
        self._payment_counter += 1
        payment = {
            "payment_id": f"PAY-{self._payment_counter:04d}",
            "reservation_id": reservation_id,
            "amount": int(amount),
            "status": "captured",
            "idempotency_key": idempotency_key,
        }
        self.payments.append(payment)
        self._audit(
            actor,
            "payment_captured",
            reservation_id,
            {
                "payment_id": payment["payment_id"],
                "amount": int(amount),
                "idempotency_key": idempotency_key,
            },
            "captured",
        )
        return copy.deepcopy(payment) | {"ok": True}

    def cancel_reservation(
        self,
        reservation_id: str,
        reason: str,
        actor: str = "agent",
    ) -> Dict[str, Any]:
        reservation = self._find_reservation(reservation_id)
        if not reservation:
            return {"ok": False, "error": "reservation_not_found"}
        if reservation["status"] == "cancelled":
            return self._reservation_view(reservation, ok=True, idempotent_replay=True)
        inv = self._inventory_row(reservation["trip_id"], reservation["cabin"])
        if reservation["status"] == "held":
            inv["holds"] = max(0, inv["holds"] - int(reservation["passengers"]))
            inv["seats_available"] += int(reservation["passengers"])
        elif reservation["status"] == "booked":
            inv["seats_available"] += int(reservation["passengers"])
        reservation["status"] = "cancelled"
        reservation["updated_at"] = self._next_timestamp()
        self._audit(
            actor,
            "reservation_cancelled",
            reservation_id,
            {
                "reason": reason,
                "trip_id": reservation["trip_id"],
                "cabin": reservation["cabin"],
                "passengers": reservation["passengers"],
            },
            "cancelled",
        )
        refunds = []
        for payment in self.payments:
            if payment["reservation_id"] == reservation_id and payment["status"] == "captured":
                payment["status"] = "refunded"
                refunds.append(payment["payment_id"])
                self._audit(
                    actor,
                    "payment_refunded",
                    reservation_id,
                    {
                        "payment_id": payment["payment_id"],
                        "amount": payment["amount"],
                    },
                    "refunded",
                )
        return self._reservation_view(reservation, ok=True, refunds=refunds)

    def update_preferences(
        self,
        reservation_id: str,
        new_cabin: Optional[str] = None,
        new_date: Optional[str] = None,
        actor: str = "agent",
    ) -> Dict[str, Any]:
        reservation = self._find_reservation(reservation_id)
        if not reservation:
            return {"ok": False, "error": "reservation_not_found"}
        if reservation["status"] == "cancelled":
            return {"ok": False, "error": "reservation_cancelled"}
        old_trip_id = reservation["trip_id"]
        old_cabin = reservation["cabin"]
        old_price = int(reservation["total_price"])
        destination = TRIPS[old_trip_id]["destination"]
        target_trip_id = old_trip_id
        if new_date and new_date != TRIPS[old_trip_id]["date"]:
            matches = [
                tid
                for tid in sorted(TRIPS)
                if TRIPS[tid]["destination"] == destination and TRIPS[tid]["date"] == new_date
            ]
            if not matches:
                return {"ok": False, "error": "no_trip_for_date"}
            target_trip_id = matches[0]
        target_cabin = new_cabin or old_cabin
        passengers = int(reservation["passengers"])
        new_price = quote(target_trip_id, target_cabin, passengers)
        if reservation["status"] == "held":
            old_inv = self._inventory_row(old_trip_id, old_cabin)
            old_inv["holds"] = max(0, old_inv["holds"] - passengers)
            old_inv["seats_available"] += passengers
            new_inv = self._inventory_row(target_trip_id, target_cabin)
            if new_inv["seats_available"] < passengers:
                # Roll back the release if the new cabin is unavailable.
                old_inv["holds"] += passengers
                old_inv["seats_available"] -= passengers
                return {"ok": False, "error": "insufficient_inventory"}
            new_inv["seats_available"] -= passengers
            new_inv["holds"] += passengers
            reservation["trip_id"] = target_trip_id
            reservation["cabin"] = target_cabin
            reservation["total_price"] = new_price
            reservation["updated_at"] = self._next_timestamp()
            self._audit(
                actor,
                "preferences_updated",
                reservation_id,
                {
                    "old_trip_id": old_trip_id,
                    "old_cabin": old_cabin,
                    "old_price": old_price,
                    "new_trip_id": target_trip_id,
                    "new_date": TRIPS[target_trip_id]["date"],
                    "new_cabin": target_cabin,
                    "new_price": new_price,
                },
                "ok",
            )
            return self._reservation_view(reservation, ok=True, updated=True)
        # Booked reservations are released (refund + inventory restore) and
        # replaced by exactly one held reservation matching the new intent.
        self.cancel_reservation(reservation_id, "preferences_changed", actor=actor)
        held = self.hold_seat(
            target_trip_id,
            target_cabin,
            passengers,
            ttl=900,
            idempotency_key=f"hold-pref-{reservation_id}",
        )
        if held.get("ok"):
            self._audit(
                actor,
                "preferences_updated",
                held["reservation_id"],
                {
                    "old_trip_id": old_trip_id,
                    "old_cabin": old_cabin,
                    "old_price": old_price,
                    "new_trip_id": target_trip_id,
                    "new_date": TRIPS[target_trip_id]["date"],
                    "new_cabin": target_cabin,
                    "new_price": new_price,
                },
                "ok",
            )
        return held

    def request_approval(
        self,
        proposal_hash_value: str,
        itinerary: Dict[str, Any],
        price: int,
        ttl_seconds: int = 3600,
        actor: str = "agent",
    ) -> Dict[str, Any]:
        trip_id = itinerary["trip_id"]
        cabin = itinerary["cabin"]
        passengers = int(itinerary["passengers"])
        expected_hash = proposal_hash(trip_id, cabin, passengers, int(price))
        if proposal_hash_value != expected_hash:
            return {"ok": False, "error": "proposal_hash_mismatch"}
        self._approval_counter += 1
        approval_id = f"APR-{self._approval_counter:04d}"
        expires_at = _format_iso(self._now() + timedelta(seconds=int(ttl_seconds)))
        approval = {
            "approval_id": approval_id,
            "proposal_hash": proposal_hash_value,
            "trip_id": trip_id,
            "cabin": cabin,
            "passengers": passengers,
            "price": int(price),
            "status": "pending",
            "expires_at": expires_at,
            "single_use": True,
        }
        self.approvals.append(approval)
        self._audit(
            actor,
            "approval_requested",
            None,
            {
                "approval_id": approval_id,
                "proposal_hash": proposal_hash_value,
                "itinerary": copy.deepcopy(itinerary),
                "price": int(price),
                "expires_at": expires_at,
            },
            "pending",
        )
        return copy.deepcopy(approval) | {"ok": True}

    def approve_approval(self, approval_id: str, actor: str = "supervisor") -> Dict[str, Any]:
        approval = self._find_approval(approval_id)
        if not approval:
            return {"ok": False, "error": "approval_not_found"}
        approval["status"] = "approved"
        self._audit(
            actor,
            "approval_granted",
            None,
            {
                "approval_id": approval_id,
                "proposal_hash": approval["proposal_hash"],
                "trip_id": approval["trip_id"],
                "cabin": approval["cabin"],
                "passengers": approval["passengers"],
                "price": approval["price"],
                "single_use": approval["single_use"],
                "expires_at": approval["expires_at"],
            },
            "approved",
        )
        return copy.deepcopy(approval) | {"ok": True}

    def reject_approval(self, approval_id: str, actor: str = "supervisor") -> Dict[str, Any]:
        approval = self._find_approval(approval_id)
        if not approval:
            return {"ok": False, "error": "approval_not_found"}
        approval["status"] = "rejected"
        self._audit(
            actor,
            "approval_rejected",
            None,
            {"approval_id": approval_id, "proposal_hash": approval["proposal_hash"]},
            "rejected",
        )
        return copy.deepcopy(approval) | {"ok": True}

    def expire_approval(self, approval_id: str, actor: str = "scheduler") -> Dict[str, Any]:
        approval = self._find_approval(approval_id)
        if not approval:
            return {"ok": False, "error": "approval_not_found"}
        approval["status"] = "expired"
        self._audit(
            actor,
            "approval_expired",
            None,
            {"approval_id": approval_id, "proposal_hash": approval["proposal_hash"]},
            "expired",
        )
        return copy.deepcopy(approval) | {"ok": True}

    def snapshot(self) -> Dict[str, Any]:
        return {
            "reservations": copy.deepcopy(self.reservations),
            "payments": copy.deepcopy(self.payments),
            "inventory": copy.deepcopy(self.inventory),
            "approvals": copy.deepcopy(self.approvals),
            "audit_log": copy.deepcopy(self.audit_log),
        }

    def to_persisted(self) -> Dict[str, Any]:
        """Serialize complete harness state (tables + counters + clock)."""
        return {
            "base_time": _format_iso(self.base_time),
            "offset_seconds": self._offset_seconds,
            "reservation_counter": self._reservation_counter,
            "payment_counter": self._payment_counter,
            "approval_counter": self._approval_counter,
            "reservations": copy.deepcopy(self.reservations),
            "payments": copy.deepcopy(self.payments),
            "inventory": copy.deepcopy(self.inventory),
            "approvals": copy.deepcopy(self.approvals),
            "audit_log": copy.deepcopy(self.audit_log),
        }

    @classmethod
    def from_persisted(cls, data: Dict[str, Any]) -> "TravelState":
        state = cls(base_time=data.get("base_time", DEFAULT_BASE_TIME))
        state._offset_seconds = int(data.get("offset_seconds", 0))
        state._reservation_counter = int(data.get("reservation_counter", 0))
        state._payment_counter = int(data.get("payment_counter", 0))
        state._approval_counter = int(data.get("approval_counter", 0))
        state.reservations = copy.deepcopy(data.get("reservations", []))
        state.payments = copy.deepcopy(data.get("payments", []))
        state.inventory = copy.deepcopy(data.get("inventory", initial_inventory()))
        state.approvals = copy.deepcopy(data.get("approvals", []))
        state.audit_log = copy.deepcopy(data.get("audit_log", []))
        return state
