import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LastResort } from './LastResort';

vi.mock('@/app/backup', () => ({ emergencyExport: vi.fn(async () => 'boxy-full-2026-09-04-emergency.json') }));

function Boom(): never {
  throw new Error('render exploded');
}

describe('LastResort boundary', () => {
  it('renders children while nothing fails', () => {
    render(
      <LastResort>
        <p>fine</p>
      </LastResort>,
    );
    expect(screen.getByText('fine')).toBeInTheDocument();
  });

  it('shows the error, keeps the data path open and can export without the app shell', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <LastResort>
        <Boom />
      </LastResort>,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Error: render exploded');
    expect(screen.getByRole('button', { name: /Reload/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Download a backup/ }));
    await waitFor(() => expect(alert).toHaveTextContent('boxy-full-2026-09-04-emergency.json'));
    spy.mockRestore();
  });
});
