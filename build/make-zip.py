# يجمع ملف التنصيب + ملفات الترحيب والتعليمات بملف ZIP واحد باسم التطبيق والإصدار
import sys, zipfile, glob, os
version, out_dir = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
setup = glob.glob(os.path.join(out_dir, 'IBRA-Attendance-Setup-*.exe'))[0]
name = os.path.basename(setup)
zip_path = os.path.join(out_dir, f'IBRA-Attendance-v{version}.zip')
def doc(fn):
    t = open(os.path.join(here, 'release-docs', fn), encoding='utf-8').read()
    t = t.replace('{VERSION}', version).replace('{SETUP}', name).replace('\n', '\r\n')
    return '﻿'.encode('utf-8') + t.encode('utf-8')   # BOM حتى يفتحه Notepad صح
folder = f'بصمة IBRA {version}/'
with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    z.writestr(folder + 'اقرأني - ترحيب ومعلومات.txt', doc('welcome.txt'))
    z.writestr(folder + 'تعليمات التنصيب.txt', doc('install.txt'))
    z.write(setup, folder + name)
print(zip_path, os.path.getsize(zip_path))
