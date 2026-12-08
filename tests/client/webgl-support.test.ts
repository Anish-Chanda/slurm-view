/** @jest-environment jsdom */
import { isWebGLAvailable } from '../../src/client/features/racks/webgl-support';

describe('isWebGLAvailable', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('false when the canvas context is unavailable (e.g. jsdom, a thin client)', () => {
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(isWebGLAvailable()).toBe(false);
  });

  test('true when a webgl2 context is returned', () => {
    jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((type: string) => (type === 'webgl2' ? ({} as unknown as RenderingContext) : null));
    expect(isWebGLAvailable()).toBe(true);
  });

  test('false, not throwing, if getContext itself throws', () => {
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('blocked by policy');
    });
    expect(() => isWebGLAvailable()).not.toThrow();
    expect(isWebGLAvailable()).toBe(false);
  });
});
