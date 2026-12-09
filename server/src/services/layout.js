import { z } from 'zod';

export const layoutSchema = z
  .object({
    rows: z.number().int().min(2).max(26),
    seatsPerRow: z.number().int().min(2).max(40),
    aisleAfter: z.array(z.number().int().min(1).max(39)).max(4).default([]),
    premiumRows: z.number().int().min(0).max(26).default(0),
    vipRows: z.number().int().min(0).max(26).default(0),
    accessibleSeats: z.number().int().min(0).max(8).default(2),
  })
  .refine((l) => l.premiumRows + l.vipRows <= l.rows, { message: 'Premium + VIP rows cannot exceed total rows.', path: ['premiumRows'] })
  .refine((l) => l.aisleAfter.every((n) => n < l.seatsPerRow), { message: 'Aisles must be inside the row.', path: ['aisleAfter'] });

const rowLabel = (i) => String.fromCharCode(65 + i);

/**
 * Generate a seat grid. Row A is nearest the screen. The last `vipRows` rows are
 * VIP recliners, the `premiumRows` before them are premium, and the outermost
 * seats of row A are wheelchair-accessible spaces. A walkway row separates the
 * VIP section.
 */
export function generateSeats(layout) {
  const l = layoutSchema.parse(layout);
  const aisles = [...new Set(l.aisleAfter)].sort((a, b) => a - b);
  const vipStart = l.rows - l.vipRows;
  const premiumStart = vipStart - l.premiumRows;
  const seats = [];
  for (let r = 0; r < l.rows; r++) {
    const type = r >= vipStart ? 'vip' : r >= premiumStart ? 'premium' : 'standard';
    const gridRow = r + 1 + (l.vipRows > 0 && r >= vipStart ? 1 : 0);
    for (let n = 1; n <= l.seatsPerRow; n++) {
      const aislesBefore = aisles.filter((a) => a < n).length;
      const half = Math.ceil(l.accessibleSeats / 2);
      const accessible = r === 0 && l.accessibleSeats > 0 && (n <= half || n > l.seatsPerRow - (l.accessibleSeats - half));
      seats.push({
        rowLabel: rowLabel(r),
        seatNumber: n,
        seatType: accessible ? 'accessible' : type,
        gridRow,
        gridCol: n + aislesBefore,
      });
    }
  }
  return seats;
}

export async function insertSeats(db, auditoriumId, seats) {
  await db.query(
    `INSERT INTO seats (auditorium_id, row_label, seat_number, seat_type, grid_row, grid_col)
     SELECT $1, x.r, x.n, x.t, x.gr, x.gc
       FROM unnest($2::text[], $3::smallint[], $4::text[], $5::smallint[], $6::smallint[]) AS x(r, n, t, gr, gc)`,
    [
      auditoriumId,
      seats.map((s) => s.rowLabel),
      seats.map((s) => s.seatNumber),
      seats.map((s) => s.seatType),
      seats.map((s) => s.gridRow),
      seats.map((s) => s.gridCol),
    ],
  );
}
