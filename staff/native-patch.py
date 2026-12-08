# إعدادات أندرويد والايفون بعد إنشاء المشروعين: الكاميرا والمايكروفون والصور والأيقونة
import sys, os, re, glob, shutil, plistlib, subprocess
plat = sys.argv[1]
if plat == 'android':
    m = 'android/app/src/main/AndroidManifest.xml'
    s = open(m).read()
    for p in ['CAMERA', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'READ_MEDIA_IMAGES']:
        tag = f'<uses-permission android:name="android.permission.{p}" />'
        if tag not in s: s = s.replace('</manifest>', '    ' + tag + '\n</manifest>')
    open(m, 'w').write(s)
    sizes = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
    for d, px in sizes.items():
        for name in ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']:
            f = f'android/app/src/main/res/mipmap-{d}/{name}'
            if os.path.exists(f):
                size = int(px * 2.25) if 'foreground' in name else px
                subprocess.run(['convert', 'resources/icon-1024.png', '-resize', f'{size}x{size}', f], check=True)
    # الأيقونة التكيفية: خلفية سودة
    for f in glob.glob('android/app/src/main/res/values/ic_launcher_background.xml'):
        open(f, 'w').write('<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="ic_launcher_background">#0B0B0D</color></resources>\n')
    print('android patched')
else:
    pf = 'ios/App/Podfile'
    t = open(pf).read(); t = re.sub(r"platform :ios, '[\d.]+'", "platform :ios, '14.0'", t); open(pf, 'w').write(t)
    px = 'ios/App/App.xcodeproj/project.pbxproj'
    t = open(px).read(); t = re.sub(r'IPHONEOS_DEPLOYMENT_TARGET = [\d.]+;', 'IPHONEOS_DEPLOYMENT_TARGET = 14.0;', t); open(px, 'w').write(t)
    p = 'ios/App/App/Info.plist'
    d = plistlib.load(open(p, 'rb'))
    d.update({'CFBundleDisplayName': 'بصمة IBRA', 'CFBundleShortVersionString': '1.0.0', 'CFBundleVersion': '1', 'UIUserInterfaceStyle': 'Dark',
              'NSCameraUsageDescription': 'الكاميرا تستخدم لمسح رمز الدخول', 'NSMicrophoneUsageDescription': 'المايكروفون يستخدم للرسائل الصوتية بالدردشة',
              'NSPhotoLibraryUsageDescription': 'لإرسال الصور بالدردشة', 'ITSAppUsesNonExemptEncryption': False})
    plistlib.dump(d, open(p, 'wb'))
    for i in glob.glob('ios/App/App/Assets.xcassets/AppIcon.appiconset/*.png'): shutil.copy('resources/icon-1024.png', i)
    print('ios patched')
