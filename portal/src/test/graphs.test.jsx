import { act, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { BarChart } from '../components/BarChart.jsx';

afterEach(() => vi.unstubAllGlobals());

const bars = [
  { key: 'a', label: 'Mon', short: 'M', value: 5 },
  { key: 'b', label: 'Tue', short: 'T', value: 10 },
];
const chart = (b = bars) => <BarChart bars={b} format={String} label="Per day" />;

test('A graph waits until it is on screen, and new numbers do not play it again', () => {
  let show;
  const disconnect = vi.fn();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback) {
        show = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const { container, rerender } = render(chart());
  const figure = container.querySelector('.bar-chart');
  expect(figure).toHaveClass('grow-wait');
  act(() => show([{ isIntersecting: false }]));
  expect(figure).toHaveClass('grow-wait');
  act(() => show([{ isIntersecting: true }]));
  expect(figure).not.toHaveClass('grow-wait');
  expect(disconnect).toHaveBeenCalled();

  const bar = container.querySelector('.bar');
  rerender(chart([{ ...bars[0], value: 8 }, bars[1]]));
  expect(container.querySelector('.bar')).toBe(bar); // the same bar, no new start
  expect(figure).not.toHaveClass('grow-wait');
});

test('Without IntersectionObserver the bars show at once', () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const { container } = render(chart());
  expect(container.querySelector('.grow-wait')).toBeNull();
});
