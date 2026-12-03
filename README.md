# Snap Wrap

Snap Wrap is a local Windows packing recorder. With a camera active, show an outbound waybill to start recording. Move the waybill out of view, then show the same code again to stop and save. The dashboard lets you review the video and parcel photos.

## Install on Windows

Download [the x64 installer](release/SnapWrap-Setup-0.2.3-x64.exe) and run it. Choose a parcel storage folder during setup. The desktop app requires the Microsoft Edge WebView2 Evergreen Runtime.

## Run from source

With Python installed, double-click **Start Packing Recorder.cmd** to launch the browser version. Select **Try demo camera** to try the station without a webcam.

The desktop entry point is `desktop/main.py`. Windows packaging dependencies and the build script are in `packaging/`. The installer is built with PyInstaller and Inno Setup.
