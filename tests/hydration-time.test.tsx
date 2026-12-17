import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HappyHourFinder from '@/app/components/HappyHourFinder';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

describe('HappyHourFinder - Hydration-Safe Time Initialization', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('initializes day select to Saturday on Saturday afternoon', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 19, 15, 30, 0)); // Saturday 3:30 PM

    render(<HappyHourFinder restaurants={[]} />);
    fireEvent.click(screen.getByTestId('filters-trigger'));
    expect((screen.getByLabelText('Day') as HTMLSelectElement).value).toBe('Saturday');
    expect((screen.getByLabelText('Time') as HTMLSelectElement).value).toBe('15:00');
  });

  it('initializes time select to 09:00 at 9:00 AM', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 17, 9, 15, 0));

    render(<HappyHourFinder restaurants={[]} />);
    fireEvent.click(screen.getByTestId('filters-trigger'));
    expect((screen.getByLabelText('Time') as HTMLSelectElement).value).toBe('09:00');
  });

  it('initializes time select to 00:00 at midnight and displays 12:00 AM', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 17, 0, 5, 0));

    render(<HappyHourFinder restaurants={[]} />);
    fireEvent.click(screen.getByTestId('filters-trigger'));
    const select = screen.getByLabelText('Time') as HTMLSelectElement;
    expect(select.value).toBe('00:00');
    expect(select.selectedOptions[0].textContent).toBe('12:00 AM');
  });

  it('initializes time select to 12:00 at noon and displays 12:00 PM', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 17, 12, 0, 0));

    render(<HappyHourFinder restaurants={[]} />);
    fireEvent.click(screen.getByTestId('filters-trigger'));
    const select = screen.getByLabelText('Time') as HTMLSelectElement;
    expect(select.value).toBe('12:00');
    expect(select.selectedOptions[0].textContent).toBe('12:00 PM');
  });

  it('initializes time select to 23:00 at 11:00 PM and displays 11:00 PM', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 17, 23, 45, 0));

    render(<HappyHourFinder restaurants={[]} />);
    fireEvent.click(screen.getByTestId('filters-trigger'));
    const select = screen.getByLabelText('Time') as HTMLSelectElement;
    expect(select.value).toBe('23:00');
    expect(select.selectedOptions[0].textContent).toBe('11:00 PM');
  });
});
