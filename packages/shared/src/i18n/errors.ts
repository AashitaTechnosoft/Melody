import { defineArea } from './define.ts';

/**
 * What to tell the person when something fails, by the API's error code (ApiError.code) and for the
 * browser's own failures. The client shows these instead of the server's English message; a code not
 * here shows the server's message as it is.
 */
export const errors = defineArea({
  about:
    'Error messages of Melody, a song-making app, shown under a button or in a small box. Keep them short, calm and plain.',
  en: {
    unreachable: 'Can’t reach the Melody server. Check your connection and try again.',
    generic: 'Something went wrong. Please try again.',
    retryIn: '{message} Try again in about {seconds} s.',
    // API codes
    internal: 'Something went wrong.',
    validation_error: 'Some fields are missing or invalid.',
    sign_in_required: 'Please sign in for this.',
    invalid_token: 'Your session has expired. Please sign in again.',
    too_many_guests: 'Too many new guests from this network. Try again later, or sign in.',
    signed_in: 'Sign out before creating another account.',
    email_taken: 'An account with this email already exists. Sign in instead.',
    invalid_credentials: 'That email and password don’t match.',
    google_off: 'Signing in with Google is not set up yet.',
    invalid_google_token: 'Google couldn’t confirm it was you. Please try again.',
    email_code_off: 'Signing in with an email code is not set up on this server.',
    too_many_requests: 'Too many codes for this email. Please try again in an hour.',
    email_not_sent: 'We couldn’t send the email just now. Please try again, or sign in another way.',
    code_invalid: 'That code is wrong or has expired. Check the email, or send a new code.',
    passkey_expired: 'That took too long. Please try again.',
    passkey_failed: 'That passkey didn’t work. Please try again.',
    passkey_exists: 'This passkey is already saved.',
    unknown_passkey: 'This passkey isn’t linked to a Melody account. Sign in another way, then add it in Settings.',
    last_passkey: 'This passkey is the only way into your account, because it has no email. Add another passkey before removing this one.',
    forbidden: 'You can’t do that with this account.',
    // The device's own passkey failures
    passkeyOnDevice: 'This device already has a passkey for your account.',
    passkeyNoDevice: 'Your device couldn’t use a passkey here. Try another way to sign in.',
  },
  hi: {
    unreachable: 'Melody सर्वर तक नहीं पहुँच पा रहे। अपना कनेक्शन देखें और फिर कोशिश करें।',
    generic: 'कुछ गड़बड़ हो गई। फिर कोशिश करें।',
    retryIn: '{message} लगभग {seconds} सेकंड बाद फिर कोशिश करें।',
    internal: 'कुछ गड़बड़ हो गई।',
    validation_error: 'कुछ जानकारी छूट गई है या ग़लत है।',
    sign_in_required: 'इसके लिए साइन इन करें।',
    invalid_token: 'आपका सेशन ख़त्म हो गया। फिर से साइन इन करें।',
    too_many_guests: 'इस नेटवर्क से बहुत सारे नए मेहमान आ चुके हैं। थोड़ी देर बाद कोशिश करें, या साइन इन करें।',
    signed_in: 'दूसरा अकाउंट बनाने से पहले साइन आउट करें।',
    email_taken: 'इस ईमेल से अकाउंट पहले से है। उसी से साइन इन करें।',
    invalid_credentials: 'ईमेल और पासवर्ड मेल नहीं खाते।',
    google_off: 'Google से साइन इन अभी चालू नहीं है।',
    invalid_google_token: 'Google पक्का नहीं कर पाया कि यह आप हैं। फिर कोशिश करें।',
    email_code_off: 'इस सर्वर पर ईमेल कोड से साइन इन चालू नहीं है।',
    too_many_requests: 'इस ईमेल पर बहुत सारे कोड जा चुके हैं। एक घंटे बाद कोशिश करें।',
    email_not_sent: 'अभी ईमेल नहीं भेज पाए। फिर कोशिश करें, या किसी और तरीक़े से साइन इन करें।',
    code_invalid: 'यह कोड ग़लत है या इसका समय निकल गया। ईमेल देखें, या नया कोड भेजें।',
    passkey_expired: 'बहुत देर हो गई। फिर कोशिश करें।',
    passkey_failed: 'यह पासकी नहीं चली। फिर कोशिश करें।',
    passkey_exists: 'यह पासकी पहले से सेव है।',
    unknown_passkey: 'यह पासकी किसी Melody अकाउंट से नहीं जुड़ी। किसी और तरीक़े से साइन इन करें, फिर सेटिंग्स में इसे जोड़ें।',
    last_passkey: 'आपके अकाउंट में ईमेल नहीं है, इसलिए अंदर आने का यही एक रास्ता है। इसे हटाने से पहले एक और पासकी जोड़ें।',
    forbidden: 'इस अकाउंट से यह नहीं हो सकता।',
    passkeyOnDevice: 'इस डिवाइस पर आपके अकाउंट की पासकी पहले से है।',
    passkeyNoDevice: 'आपका डिवाइस यहाँ पासकी नहीं चला पाया। साइन इन का कोई और तरीक़ा अपनाएँ।',
  },
});
