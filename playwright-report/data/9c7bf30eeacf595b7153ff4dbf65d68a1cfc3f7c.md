# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: admin-v2.spec.js >> Test E - Logout >> should log out and return to login screen
- Location: tests\e2e\admin-v2.spec.js:184:3

# Error details

```
Error: browserContext.newPage: Executable doesn't exist at C:\Users\ishit\AppData\Local\ms-playwright\ffmpeg-1013\ffmpeg-win64.exe
╔═════════════════════════════════════════════════════════════════╗
║ Video rendering requires ffmpeg binary.                         ║
║ Downloading it will not affect any of the system-wide settings. ║
║ Please run the following command:                               ║
║                                                                 ║
║     npx playwright install ffmpeg                               ║
║                                                                 ║
║ <3 Playwright Team                                              ║
╚═════════════════════════════════════════════════════════════════╝
```