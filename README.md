# Tuni — বাংলা ব্যক্তিগত সহকারী

টুনি বাংলা ও Banglish কমান্ড বুঝে কেনাকাটার লিস্ট আর কাজের লিস্টে আইটেম যোগ করে, দেখায়, সম্পন্ন করে এবং নিশ্চিত করার পর মুছে দেয়। ভাষার মডেল ব্রাউজারেই চলে। FastAPI ও SQL অ্যাকাউন্ট, চ্যাট, লিস্ট এবং সেটিংস সেভ করে।

## Windows-এ চালাও

1. ZIP extract করে যে `Tuni_Chatbot` ফোল্ডারে `index.html` ও `requirements.txt` আছে, সেখানে PowerShell খোলো।
2. Python 3.13 দিয়ে প্রথমবার dependencies install করো। এরপর অ্যাপ চালাও।

       py -3.13 -m pip install -r requirements.txt
       py -3.13 start_tuni.py

3. ব্রাউজার না খুললে http://127.0.0.1:8000/ খোলো। **অ্যাকাউন্ট খোলো** দিয়ে শুরু করো। একই পিসিতে TicketRoute-এর সঙ্গে চালালে `py -3.13 start_tuni.py --port 8001` দিয়ে টুনির আলাদা port ব্যবহার করো।

## SQL-এ কী থাকে

- `accounts` ও `sessions` টেবিলে ইমেইল, salted password hash এবং সাইন-ইন সেশনের token hash থাকে।
- `profiles`-এ নাম, থিম এবং সম্পন্ন আইটেম দেখানোর পছন্দ থাকে।
- `list_items`-এ কাজ ও বাজারের লিস্টের আইটেম এবং তাদের অবস্থা থাকে।
- `chat_messages`-এ ইউজার ও টুনির চ্যাটের ইতিহাস থাকে।

লোকাল ডেটাবেস ফাইল `data/tuni.sqlite3`। সাইন আউট করে বা সার্ভার রিস্টার্টের পর আবার সাইন ইন করলে আগের ডেটা পাওয়া যাবে। পুরোনো ব্রাউজার-ভিত্তিক টুনি একই ঠিকানায় ব্যবহার করা হয়ে থাকলে, অ্যাকাউন্ট তৈরির সময় চাইলে সেই ব্রাউজারের চ্যাট ও লিস্ট নিয়ে আসা যাবে। ব্রাউজার আলাদা ঠিকানার ডেটা আলাদা রাখে।

## Render-এ প্রকাশ করো

1. ফোল্ডারের সব ফাইল একটি GitHub repo-এর মূল পেজে আপলোড করো। Render-এ **New → Blueprint** দিয়ে repo সংযোগ করো।
2. একটি স্থায়ী PostgreSQL ডেটাবেসের connection string Render-এর `DATABASE_URL` secret হিসেবে দাও। YAML একটি Free web service তৈরি করে। Database service এবং তার খরচ তোমার বেছে নেওয়া provider-এর ওপর নির্ভর করে।
3. Deploy Live হলে নতুন লিংকে অ্যাকাউন্ট খুলে চ্যাট ও লিস্ট টেস্ট করো। একই অ্যাকাউন্টে অন্য ব্রাউজার থেকেও সাইন ইন করে সেভ করা ডেটা দেখা যাবে।

## চ্যাট পরীক্ষা করো

- বাজারের লিস্টে কমলা যোগ করো
- Bazarer liste peyara ontorbhukto koro
- বাজারের লিস্ট দেখাও
- বাজারের লিস্টে কমলা কেনা হয়েছে
- বাজারের ফর্দ থেকে কমলা কেটে দাও

## Intent model

Linear SVM ও word/character TF-IDF মডেল বাংলা ও Banglish কমান্ডের অর্থ অনুমান করে। Browser export Kaggle results-এর ২৮৫টি prediction পুনরুৎপাদন করেছে। Evaluation data-তে authored Tuni examples এবং Amazon MASSIVE-এর Bengali list-command subset আছে।

MASSIVE attribution: FitzGerald et al., ACL 2023, https://aclanthology.org/2023.acl-long.235/ — CC BY 4.0, https://creativecommons.org/licenses/by/4.0/.
