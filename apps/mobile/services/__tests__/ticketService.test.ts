import { groupTicketsByEvent, type AttendeeTicket } from '../ticketService';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
}));

const ticket = (
  id: string,
  eventTitle: string,
  date: string,
  quantity?: number
): AttendeeTicket => ({
  id,
  eventTitle,
  date,
  seat: 'General Admission',
  txHash: 'hash',
  quantity,
});

describe('groupTicketsByEvent', () => {
  it('groups tickets by event and returns deterministic date and ticket order', () => {
    const groups = groupTicketsByEvent([
      ticket('ticket-z', 'Later Event', 'Oct 20, 2026'),
      ticket('ticket-2', 'Same Event', 'Oct 15, 2026', 2),
      ticket('ticket-1', 'Same Event', 'Oct 15, 2026'),
      ticket('ticket-a', 'Earlier Event', 'Oct 10, 2026'),
    ]);

    expect(groups.map(({ eventTitle, date }) => [eventTitle, date])).toEqual([
      ['Earlier Event', 'Oct 10, 2026'],
      ['Same Event', 'Oct 15, 2026'],
      ['Later Event', 'Oct 20, 2026'],
    ]);
    expect(groups[1].tickets.map(({ id }) => id)).toEqual(['ticket-1', 'ticket-2']);
    expect(groups[1].ticketCount).toBe(3);
  });
});
