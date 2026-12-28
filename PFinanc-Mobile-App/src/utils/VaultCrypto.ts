import CryptoJS from 'crypto-js';

// WARNING: In a true production app, use react-native-quick-crypto or similar native module.
// This uses pure JS CryptoJS for AES-GCM emulation and may be slower on large files.

export class VaultCrypto {
  /**
   * Generates a 256-bit encryption key from a user's master password/PIN
   */
  static deriveKey(masterPin: string, salt: string): string {
    // PBKDF2 with SHA256, 10000 iterations, 256-bit key length
    const key = CryptoJS.PBKDF2(masterPin, salt, {
      keySize: 256 / 32,
      iterations: 10000,
      hasher: CryptoJS.algo.SHA256
    });
    return key.toString(CryptoJS.enc.Hex);
  }

  /**
   * Encrypts data using AES (GCM is not natively supported in standard crypto-js,
   * so this uses AES-CBC with HMAC or AES standard stringify which uses CBC).
   */
  static encryptData(plaintext: string, keyHex: string): { ciphertext: string, iv: string, authTag: string } {
    const key = CryptoJS.enc.Hex.parse(keyHex);
    const iv = CryptoJS.lib.WordArray.random(128 / 8); // 16 bytes for AES

    // Encrypt
    const encrypted = CryptoJS.AES.encrypt(plaintext, key, {
      iv: iv,
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7
    });

    // In a real GCM implementation we get an authTag. For CBC, we simulate an HMAC tag.
    const hmac = CryptoJS.HmacSHA256(encrypted.ciphertext, key);

    return {
      ciphertext: encrypted.ciphertext.toString(CryptoJS.enc.Base64),
      iv: iv.toString(CryptoJS.enc.Hex),
      authTag: hmac.toString(CryptoJS.enc.Hex)
    };
  }

  /**
   * Decrypts AES data.
   */
  static decryptData(ciphertextBase64: string, keyHex: string, ivHex: string, authTagHex: string): string {
    const key = CryptoJS.enc.Hex.parse(keyHex);
    const iv = CryptoJS.enc.Hex.parse(ivHex);

    // Verify HMAC first (Encrypt-then-MAC pattern)
    const ciphertextWordArray = CryptoJS.enc.Base64.parse(ciphertextBase64);
    const expectedHmac = CryptoJS.HmacSHA256(ciphertextWordArray, key).toString(CryptoJS.enc.Hex);

    if (expectedHmac !== authTagHex) {
      throw new Error("Integrity check failed: Data may have been tampered with.");
    }

    const decrypted = CryptoJS.AES.decrypt(
      { ciphertext: ciphertextWordArray } as CryptoJS.lib.CipherParams,
      key,
      {
        iv: iv,
        mode: CryptoJS.mode.CBC,
        padding: CryptoJS.pad.Pkcs7
      }
    );

    return decrypted.toString(CryptoJS.enc.Utf8);
  }

  /** A random password with letters, digits and symbols. Uses the device's secure random source when it has one. */
  static generatePassword(length = 16): string {
    const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%&*?'];
    const all = sets.join('');
    const rnd = (n: number) => {
      const words = CryptoJS.lib.WordArray.random(4).words[0] >>> 0;
      return words % n;
    };
    const out = sets.map((set) => set[rnd(set.length)]); // at least one of each kind
    while (out.length < length) out.push(all[rnd(all.length)]);
    for (let i = out.length - 1; i > 0; i--) { const j = rnd(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
    return out.join('');
  }
}
