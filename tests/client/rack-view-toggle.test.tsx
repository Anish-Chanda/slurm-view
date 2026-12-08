/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RackViewToggle } from '../../src/client/features/racks/RackViewToggle';

describe('RackViewToggle', () => {
  test('WebGL unavailable: 3-D is disabled with an explanatory title, 2-D is selected', () => {
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(<RackViewToggle viewMode="elevation" onChange={() => {}} />);

    const toggle2D = screen.getByRole('radio', { name: '2-D' });
    const toggle3D = screen.getByRole('radio', { name: '3-D' });
    expect(toggle2D.getAttribute('aria-checked')).toBe('true');
    expect(toggle3D.getAttribute('aria-checked')).toBe('false');
    expect((toggle3D as HTMLButtonElement).disabled).toBe(true);
    expect(toggle3D.getAttribute('title')).toBe('WebGL is not available in this browser');
    jest.restoreAllMocks();
  });

  test('WebGL available: 3-D is clickable and calls onChange with "scene3d"', async () => {
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (type: string) => (type === 'webgl2' ? ({} as unknown as RenderingContext) : null),
    );
    const onChange = jest.fn();
    render(<RackViewToggle viewMode="elevation" onChange={onChange} />);

    const toggle3D = screen.getByRole('radio', { name: '3-D' });
    expect((toggle3D as HTMLButtonElement).disabled).toBe(false);

    await userEvent.setup().click(toggle3D);
    expect(onChange).toHaveBeenCalledWith('scene3d');
    jest.restoreAllMocks();
  });

  test('reflects viewMode="scene3d" by checking the 3-D radio', () => {
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (type: string) => (type === 'webgl2' ? ({} as unknown as RenderingContext) : null),
    );
    render(<RackViewToggle viewMode="scene3d" onChange={() => {}} />);
    expect(screen.getByRole('radio', { name: '2-D' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('radio', { name: '3-D' }).getAttribute('aria-checked')).toBe('true');
    jest.restoreAllMocks();
  });
});
