# APEX Studio 2.3.0

- Voice device page: new thin, minimal face icons (all 17), same line weight everywhere.
- New minimal checkboxes (thin rounded square, filled with a tick when on).
- Dropdowns no longer close by themselves: the auto-refresh pauses while a dropdown is open.
- Text no longer fades away when you hover it (for example "View all" and "Use my exact location").
- Weather uses thin line icons instead of emoji. You can type your city ("Gaya, Bihar") so the weather is for the right place instead of a guess from the internet connection.
- Device link: Studio on your computer now also opens a small device-only door (port + 1, e.g. 4375) so the ESP32 can reach it over Wi-Fi. Only /device/ws (needs the device key) is served there. The Voice device page shows the exact address to type on the device. Turn off with APEX_DEVICE_LISTEN=false.
- Firmware 1.2.1: the screen says why it cannot connect (name not found / no answer from address / wrong key) and how to open setup.
