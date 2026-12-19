import { normaliserTelephone } from './validation';

describe('normaliserTelephone', () => {
  it.each([
    ['77 123 45 67', '+221771234567'],
    ['33.821.00.00', '+221338210000'],
    ['221771234567', '+221771234567'],
    ['00221 77 123 45 67', '+221771234567'],
    ['+33 6 12 34 56 78', '+33612345678'],
  ])('%s devient %s', (saisi, attendu) => {
    expect(normaliserTelephone(saisi)).toBe(attendu);
  });
});
