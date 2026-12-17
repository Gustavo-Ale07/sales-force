import { describe, expect, it } from 'vitest';
import { customerDependency, droppedGroups, goalGap, incompleteOrders,productionPriority, receivablesSummary, stateGrowth } from '../src/owner-view.js';

describe('owner view', () => {
  it('ages the open titles and lists what falls due in 30 days', () => {
    const title = (customerCode: number, dueDate: string, amount: string, paidAmount = '0') => ({ customerCode, dueDate, amount, paidAmount });
    const result = receivablesSummary(
      [title(1, '2026-12-01', '100'), title(1, '2026-10-01', '200'), title(2, '2026-01-01', '300', '50'), title(3, '2026-12-17', '40'), title(3, '2027-01-16', '10'), title(3, '2027-01-17', '999'), title(4, '2026-01-01', '5', '5')],
      '2026-12-17',
    );
    expect(result).toMatchObject({ overdue: '550.00', upTo30: '100.00', from31To90: '200.00', over90: '250.00', next30: '50.00' });
    expect(result.debtors.map((d) => [d.customerCode, d.value])).toEqual([[1, '300.00'], [2, '250.00']]);
    expect(result.coming).toEqual([{ customerCode: 3, value: '50.00', dueDate: '2026-12-17' }]);
  });

  it('flags the best sellers without free stock or with less than seven worked days of it', () => {
    const sold = [1, 2, 3].map((productCode) => ({ productCode, quantity: '100', value: `${400 - productCode}` }));
    const stock = [
      { productCode: 2, onHand: '50', reserved: '20' },
      { productCode: 3, onHand: '500', reserved: '0' },
    ];
    const result = productionPriority(sold, stock, 10);
    expect([result.total, result.out, result.short]).toEqual([3, 1, 1]);
    expect(result.items.map((i) => [i.productCode, i.state, i.daysLeft])).toEqual([[1, 'out', '0.0'], [2, 'short', '3.0']]);
  });

  it('compares the largest states with the month before', () => {
    const rows = [
      { uf: 'AC', month: '2026-11', value: '150' },
      { uf: 'AC', month: '2026-10', value: '100' },
      { uf: 'BA', month: '2026-11', value: '10' },
    ];
    expect(stateGrowth(rows, '2026-11', '2026-10').map((s) => [s.uf, s.changePercent])).toEqual([['AC', '50.0'], ['BA', null]]);
  });

  it('counts the orders that left without an item: removed from the order, or invoiced under the quantity first sent', () => {
    const line = (nunota: number, productCode: number, delivered: string, closed = true) => ({
      nunota,
      productCode,
      invoiceDay: '2026-11-05',
      orderedQuantity: delivered,
      deliveredQuantity: delivered,
      unitNet: '10',
      closed,
    });
    const removed = (nunota: number, productCode: number) => ({ nunota, productCode, invoiceDay: '2026-11-05', quantity: '3', value: '60' });
    const sent = [
      { nunota: 7, productCode: 1, quantity: '10', unitNet: '10' },
      // Already counted as removed: not twice.
      { nunota: 7, productCode: 9, quantity: '3', unitNet: '20' },
      // Still with a pending balance: not compared.
      { nunota: 8, productCode: 1, quantity: '10', unitNet: '10' },
    ];
    const result = incompleteOrders([line(7, 1, '8'), line(8, 1, '2', false), line(6, 2, '5'), line(5, 2, '5')], [removed(7, 9), removed(6, 9), removed(99, 9)], sent, '2026-11', new Set([9]));
    expect(result).toMatchObject({ invoicedOrders: 4, missingOrders: 2, percent: '50.0', value: '140.00', discontinuedValue: '120.00' });
    expect(result.products.map((p) => [p.productCode, p.orders, p.quantity, p.value])).toEqual([
      [9, 2, '6', '120.00'],
      [1, 1, '2', '20.00'],
    ]);
  });

  it('gives the weight of the largest customers', () => {
    const result = customerDependency([{ customerCode: 1, value: '75' }, { customerCode: 2, value: '25' }], 1);
    expect([result.percent, result.total]).toEqual(['75.0', '100.00']);
  });

  it('lists active customers that stopped taking a group', () => {
    const history = new Set(['2026-05', '2026-06', '2026-07', '2026-08']);
    const recent = new Set(['2026-10', '2026-11']);
    const row = (customerCode: number, groupCode: number, month: string) => ({ customerCode, groupCode, month, value: '90' });
    const rows = [...history].flatMap((month) => [row(1, 10, month), row(2, 10, month)]).concat(row(1, 20, '2026-11'));
    expect(droppedGroups(rows, recent, history)).toEqual([{ customerCode: 1, groupCode: 10, months: 4, value: '40.00' }]);
  });

  it('does not count a customer twice in what is missing for the goal', () => {
    const result = goalGap({
      goal: '1000',
      invoiced: '400',
      openOrders: [{ customerCode: 1, value: '100' }],
      quotes: [{ customerCode: 2, value: '50' }],
      overdue: [{ customerCode: 1, value: '70' }, { customerCode: 3, value: '30' }],
    });
    expect(result).toMatchObject({ missing: '600.00', openOrders: '100.00', quotes: '50.00', overdueCustomers: '30.00', overdueCount: 1 });
  });
});
