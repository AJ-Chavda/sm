# Fines: proof and false-data checks

Marshals record fines (administrative charges) in the **Fine** tab. The state office reviews them in the dashboard's **Fines** tab. Code: `backend/src/fines.ts`.

## What a fine needs (refused if missing)

| Rule | Why |
|---|---|
| Photo of the violation from the in-app camera (there is no gallery upload) | Proof of the offence |
| If an amount is charged: **cash only**, a receipt number and a photo of the receipt | Proof of the money |
| GPS within ±`NEED_ACC_M` m (10) when the photo is taken | Place can be trusted |
| Each photo's SHA-256 never seen before anywhere in the system; the two photos must be different | Stops reusing one photo for many fines |
| Picture at least `MIN_PHOTO_PX` (480) px on the short side | Stops screenshots / forwarded thumbnails |
| Photo time inside the marshal's duty (start … stop, ±5 min), not in the future, not older than `FINE_MAX_AGE_H` (48 h) | No back-dated fines |
| Offence from the state's offence list. **Amount: any value from ₹0, no upper limit** (state office decision, 09-12-2026) | |
| Receipt number not used before in the ULB | No duplicate fines on one receipt |
| Amount ₹0 and nothing seized: the remark must say what action was taken | No empty records |
| Offender name; mobile optional but must be a valid 10-digit Indian number | Offender can be traced |
| "Other" offence needs a written description | |

When online the fine is sent immediately, so a refusal (for example, duplicate receipt) is shown in the form to fix. When offline it is queued with both photos and sent later; if the server then refuses it, the marshal gets a message.

## Flags (saved, but marked for review)

| Flag | Rule |
|---|---|
| Outside the ULB limit | Photo point outside the boundary |
| Far from the route | No recorded route point within `FINE_ROUTE_M` (300 m) during ±15 min of the photo |
| No route recorded | No route points at all around that time |
| Uploaded late | More than 2 h between photo and upload |
| Phone clock wrong | Phone time differs from server time by more than 10 min |
| Many fines within 10 minutes | `FINE_BURST_N` (4) or more |
| Same spot | 3 or more fines within 15 m on the same day |
| Over the daily limit | More than `FINE_DAY_CAP` (30) in a day |
| Odd hours | Photo before 6 am or after 10 pm |

## Review

- Marshals cannot edit or delete a fine.
- The state office opens a fine and sees: both photos (stamped with GPS, time, address), the automatic checks, the marshal's route on a map, the offender's earlier fines (same mobile, or same name in the ULB), and the history.
- **Approve**, or **Reject** (a reason is required and is shown to the marshal). **Reopen** puts it back for review. Every action is in `fine_audit`.
- Rejected fines are not counted in any amount (dashboard, SSK figures, Excel totals).

## Seized material

Every fine has a **Seized (kg)** field (`plastic_kg`): highlighted for the single-use plastic offence, optional for others. It is added to the "plastic seized" totals on the dashboard, in SSK figures and in Excel.

## Offence list

`data/fine_rates.json` seeds the `fine_rates` table on first start (its `min`/`max` columns are no longer used). The state office edits the list in Dashboard → Fines → *Offence list*. An offence already used in a fine cannot be deleted, only switched off.
