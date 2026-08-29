# Sinhala and Tamil Localization Glossary

This glossary is the review baseline for Buyer and Admin portal translations.
Super Admin remains English-only until its own localization provider and
dictionaries are implemented.

| English concept   | Sinhala           | Tamil                  | Usage                                          |
| ----------------- | ----------------- | ---------------------- | ---------------------------------------------- |
| Order             | ඇණවුම             | ஆர்டர்                 | Use for a buyer purchase and its lifecycle.    |
| Submitted         | ඉදිරිපත් කළ       | சமர்ப்பிக்கப்பட்டது    | Initial order state awaiting review.           |
| Approved          | අනුමත කළ          | அங்கீகரிக்கப்பட்டது    | Admin-approved order or application.           |
| Rejected          | ප්‍රතික්ෂේප කළ    | நிராகரிக்கப்பட்டது     | Decision that does not permit processing.      |
| Processing        | සැකසෙමින් පවතී    | செயலாக்கப்படுகிறது     | Approved order being prepared.                 |
| Dispatched        | යවා ඇත            | அனுப்பப்பட்டது         | Order handed to delivery.                      |
| Delivered         | බෙදාහැර ඇත        | வழங்கப்பட்டது          | Delivery completed.                            |
| Cancelled         | අවලංගු කළ         | ரத்து செய்யப்பட்டது    | Cancellation permitted by the lifecycle rules. |
| Buyer             | ගැනුම්කරු         | வாங்குபவர்             | Portal customer/business user.                 |
| Business account  | ව්‍යාපාර ගිණුම    | வணிகக் கணக்கு          | Registered buyer organization.                 |
| Product           | නිෂ්පාදනය         | தயாரிப்பு              | Catalog item.                                  |
| Category          | කාණ්ඩය            | வகை                    | Catalog grouping.                              |
| Delivery address  | බෙදාහැරීමේ ලිපිනය | விநியோக முகவரி         | Destination supplied with an order.            |
| Verification code | සත්‍යාපන කේතය     | சரிபார்ப்புக் குறியீடு | OTP or email verification code.                |

Translations are reviewed for Unicode NFC normalization, correct Sinhala/Tamil
script, no English leakage in critical labels, and no machine-generated copy.
