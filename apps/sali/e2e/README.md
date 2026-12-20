# Sali on a virtual Android phone (Maestro)

Run by `.github/workflows/e2e-android.yml` on every change to the app: a release build for
x86_64 with OTA updates turned off, installed on an Android emulator, then these flows in order.
Screenshots of every step are uploaded as the run's artifact `e2e-screens`.
The live assistant flow runs only when the secret SALI_CONNECTION_CODE exists.
No flow touches a store's website: cart fill is checked on the real phone only (rule 8).
