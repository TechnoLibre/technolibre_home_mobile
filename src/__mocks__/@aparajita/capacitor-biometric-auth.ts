/**
 * Mock of @aparajita/capacitor-biometric-auth.
 *
 * Tests can use _setShouldSucceed / _setAvailable / _setDeviceIsSecure /
 * _reset to control behavior; _lastAuthenticateOptions returns the options
 * of the last authenticate call, undefined when none happened since _reset.
 */

let _shouldSucceed = true;
let _isAvailable = true;
let _deviceIsSecure = true;
let _lastOptions: unknown = undefined;

export const BiometricAuth = {
  async checkBiometry() {
    return { isAvailable: _isAvailable, deviceIsSecure: _deviceIsSecure };
  },

  async authenticate(options?: unknown) {
    _lastOptions = options;
    if (!_shouldSucceed) {
      throw new Error("Biometric authentication failed");
    }
  },

  _setAvailable(val: boolean) {
    _isAvailable = val;
  },

  _setShouldSucceed(val: boolean) {
    _shouldSucceed = val;
  },

  _setDeviceIsSecure(val: boolean) {
    _deviceIsSecure = val;
  },

  _lastAuthenticateOptions() {
    return _lastOptions;
  },

  _reset() {
    _shouldSucceed = true;
    _isAvailable = true;
    _deviceIsSecure = true;
    _lastOptions = undefined;
  },
};

export type CheckBiometryResult = {
  isAvailable: boolean;
  deviceIsSecure: boolean;
};
