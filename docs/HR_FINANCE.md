# Mwongozo wa HR na Finance

## Kabla ya kuanza

Tumia migration `202612230002_workforce` baada ya `202612230001_staff_sessions`. Sasisha Spring na Next.js pamoja. Hakiki ruhusa za taasisi kabla ya kuingiza taarifa za mishahara. Kila afisa anayesaini lazima awe na MFA, PIN na picha ya sahihi kwenye wasifu wake.

| Sehemu | Ruhusa | Jukumu la awali |
| --- | --- | --- |
| Taarifa na mikataba | `hr.records` | HR_MANAGER |
| Saa za likizo na idhini | `hr.leave` | HR_MANAGER |
| Ratiba za mikopo na mishahara | `finance.payroll` | ACCOUNTANT |
| Ripoti na CSV yenye mishahara | `finance.monthly` | ACCOUNTANT, FINANCE_MANAGER, MANAGING_DIRECTOR, CEO |
| Uhakiki wa petty cash | `finance.pay` | ACCOUNTANT |

Afisa mwingine mwenye ruhusa ndiye anayeingiza au kusaini mabadiliko ya taarifa za afisa mwenzake. Kila mfanyakazi anaweza kuona taarifa zake binafsi kupitia **Staff Portal → My balances & payslip**.

## HR

1. Fungua **Employees & contracts**, chagua mfanyakazi mwenye akaunti hai, andika namba ya mfanyakazi, idara, cheo na tarehe ya kuajiriwa. Thibitisha kwa PIN.
2. Ingiza kumbukumbu ya mkataba, aina, tarehe, mshahara ghafi wa mwezi kwa TZS na masharti. Acha tarehe ya mwisho wazi kwa mkataba usio na mwisho maalumu. Unaweza kuweka tarehe ya mwisho baadaye. Mikataba ya mtu mmoja haiwezi kuingiliana.
3. Kwenye **Annual leave**, chagua mwezi wowote wa mwaka husika. Weka saa anazostahili kwa mwaka mzima kulingana na sera ya kampuni. Fomu hutumia saa nane kwa siku. Likizo ya miaka miwili iombwe kwa maombi mawili.
4. Baada ya msimamizi kupendekeza ombi, HR hulihakiki na kusaini. Mfumo hujumlisha saa za likizo ya mwaka zilizoidhinishwa, pamoja na maombi ya awali yenye saa zilizohifadhiwa. Ombi jipya haliwezi kupitishwa likizidi salio. Kwa aina nyingine za likizo, HR huandika salio kwenye fomu.

## Finance

1. Maliza utaratibu wa maombi na sahihi. Mfanyakazi akithibitisha kupokea mkopo, fungua **Loans & payroll**, chagua mwezi wa kwanza wa makato na mfanyakazi. Fungua mkopo, andika idadi ya miezi, kisha hakiki na usaini. Mkopo hugawanywa bila riba kwa shilingi nzima. Tofauti ya mgawanyo huongezwa kwenye awamu za kwanza.
2. Salary advance mpya huwekewa kato moja la mwezi ulioombwa wakati mfanyakazi anapothibitisha kupokea. Kwa maombi ya zamani yasiyo na ratiba, hakiki makato yaliyofanyika nje ya Sifex kabla ya kuweka ratiba. Mfumo hauingizi historia ya malipo ya nje kiotomatiki.
3. Pitia payroll kwa mpangilio wa miezi. Hakiki mkataba, mshahara wa mwezi na awamu zote ambazo muda wake umefika, ikijumuisha madeni ya miezi iliyopita. Ingiza jumla ya kodi na makato mengine uliyoidhinisha pamoja na maelezo. Kwa mwezi ambao mfanyakazi ameajiriwa kwa sehemu ya mwezi, hakiki na urekebishe mshahara wa mwezi huo.
4. **Post payroll** huandika makato, hupunguza salio na hutoa payslip baada ya PIN. Hakiki kabla ya kusaini. Mwezi uliofungwa hauwezi kuandikwa tena. Mfumo hautumi fedha, haukokotoi viwango vya kodi na hauwasilishi taarifa kwenye mifumo ya kodi.
5. Kwenye **Expenses**, hakiki voucher ya petty cash kwa kuweka risiti, matumizi halisi na chenji. Jumla ya matumizi na chenji lazima ilingane na kiasi kilichotolewa. Mikopo na salary advance haziingii kwenye expenses.
6. Kwenye **Monthly report**, chagua mwezi. Ripoti inaonyesha payroll, mikopo na advance zilizotolewa, petty cash na matumizi ya kawaida. Petty cash huhesabiwa kwa mwezi wa kutolewa, na matumizi yake huonekana baada ya uhakiki. Tumia **Payroll CSV** kuhamisha mishahara iliyothibitishwa kwenda mfumo mwingine unaopokea CSV. Linda faili kwa sababu lina taarifa binafsi za mishahara.
