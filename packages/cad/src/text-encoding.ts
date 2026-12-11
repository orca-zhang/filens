const oemPages = [437, 720, 737, 775, 850, 852, 855, 857, 860, 861, 862, 863, 864, 865, 869];

export function drawingTextEncoding(codepage: string | undefined): string | undefined {
  const label = codepage?.trim().toLowerCase() ?? '';
  const oem = Number(/^(?:(?:dos|cp|ibm|oem)[_-]*)?(\d{3})$/.exec(label)?.[1]);
  if (oemPages.includes(oem)) return `cp${oem}`;
  if (oem === 858) return 'cp858';
  const windows = /^(?:(?:ansi|windows|cp|ibm)[_-]?)(125[0-8]|874)$/.exec(label)?.[1];
  if (windows) return `windows-${windows}`;
  if (['ansi_932', 'dos932', 'shift_jis'].includes(label)) return 'shift_jis';
  if (['ansi_936', 'gb2312', 'gbk'].includes(label)) return 'gbk';
  if (['ansi_949', 'ksc5601', 'euc-kr'].includes(label)) return 'euc-kr';
  if (['ansi_950', 'big5'].includes(label)) return 'big5';
  if (['dos866', 'dos_866', 'cp866', 'cp-866', 'ibm866', 'ibm_866', 'ibm-866'].includes(label)) return 'ibm866';
  const iso = /^iso[-_]?8859[-_](1[03-6]|[1-9])$/.exec(label)?.[1];
  if (iso) return `iso-8859-${iso}`;
  if (['koi8-r', 'koi8_r', 'koi8r'].includes(label)) return 'koi8-r';
  if (['koi8-u', 'koi8_u', 'koi8u'].includes(label)) return 'koi8-u';
  if (['macintosh', 'mac', 'macroman', 'x-mac-roman'].includes(label)) return 'macintosh';
  if (['tis-620', 'tis620', 'tis_620'].includes(label)) return 'windows-874';
  if (['utf-8', 'utf8'].includes(label)) return 'utf-8';
}

const windows1252C1 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

export function createCadTextDecoder(encoding: string, fatal = false): { decode(bytes: Uint8Array): string } {
  if (encoding === 'windows-1252') {
    return {
      decode(bytes) {
        const codes = new Uint16Array(Math.min(4096, bytes.length));
        let text = '';
        for (let offset = 0; offset < bytes.length; offset += codes.length) {
          const length = Math.min(codes.length, bytes.length - offset);
          for (let index = 0; index < length; index++) {
            const byte = bytes[offset + index];
            codes[index] = byte >= 0x80 && byte <= 0x9f ? windows1252C1.charCodeAt(byte - 0x80) : byte;
          }
          text += String.fromCharCode(...codes.subarray(0, length));
        }
        return text;
      }
    };
  }
  if (encoding === 'cp858') {
    const decoder = createCadTextDecoder('cp850', fatal);
    return {
      decode(bytes) {
        const text = decoder.decode(bytes);
        if (!bytes.includes(0xd5)) return text;
        let result = '';
        for (let index = 0; index < bytes.length; index++) result += bytes[index] === 0xd5 ? '€' : text[index];
        return result;
      }
    };
  }
  const page = encoding.startsWith('cp') ? oemPages.indexOf(Number(encoding.slice(2))) : -1;
  if (page < 0) return new TextDecoder(encoding, { fatal });

  // Unicode Consortium OEM mappings in page order, matching CADKit's DWG reader.
  // Each page supplies bytes 0x80–0xFF. DXF syntax and other ASCII bytes map directly.
  const highBytes = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0' +
    '\u0080\u0081éâ\u0084à\u0086çêëèïî\u008d\u008e\u008f\u0090ّْô¤ـûùءآأؤ£إئابةتثجحخدذرزسشص«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀ضطظعغفµقكلمنهوىي≡ًٌٍَُِ≈°∙·√ⁿ²■\u00a0' +
    'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρσςτυφχψ░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀ωάέήϊίόύϋώΆΈΉΊΌΎΏ±≥≤ΪΫ÷≈°∙·√ⁿ²■\u00a0' +
    'ĆüéāäģåćłēŖŗīŹÄÅÉæÆōöĢ¢ŚśÖÜø£Ø×¤ĀĪóŻżź”¦©®¬½¼Ł«»░▒▓│┤ĄČĘĖ╣║╗╝ĮŠ┐└┴┬├─┼ŲŪ╚╔╩╦╠═╬Žąčęėįšųūž┘┌█▄▌▐▀ÓßŌŃõÕµńĶķĻļņĒŅ’\u00ad±“¾¶§÷„°∙·¹³²■\u00a0' +
    'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0' +
    'ÇüéâäůćçłëŐőîŹÄĆÉĹĺôöĽľŚśÖÜŤťŁ×čáíóúĄąŽžĘę¬źČş«»░▒▓│┤ÁÂĚŞ╣║╗╝Żż┐└┴┬├─┼Ăă╚╔╩╦╠═╬¤đĐĎËďŇÍÎě┘┌█▄ŢŮ▀ÓßÔŃńňŠšŔÚŕŰýÝţ´\u00ad˝˛ˇ˘§÷¸°¨˙űŘř■\u00a0' +
    'ђЂѓЃёЁєЄѕЅіІїЇјЈљЉњЊћЋќЌўЎџЏюЮъЪаАбБцЦдДеЕфФгГ«»░▒▓│┤хХиИ╣║╗╝йЙ┐└┴┬├─┼кК╚╔╩╦╠═╬¤лЛмМнНоОп┘┌█▄Пя▀ЯрРсСтТуУжЖвВьЬ№\u00adыЫзЗшШэЭщЩчЧ§■\u00a0' +
    'ÇüéâäàåçêëèïîıÄÅÉæÆôöòûùİÖÜø£ØŞşáíóúñÑĞğ¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ºªÊËÈ�ÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµ�×ÚÛÙìÿ¯´\u00ad±�¾¶§÷¸°¨·¹³²■\u00a0' +
    'ÇüéâãàÁçêÊèÍÔìÃÂÉÀÈôõòÚùÌÕÜ¢£Ù₧ÓáíóúñÑªº¿Ò¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0' +
    'ÇüéâäàåçêëèÐðÞÄÅÉæÆôöþûÝýÖÜø£Ø₧ƒáíóúÁÍÓÚ¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0' +
    'אבגדהוזחטיךכלםמןנסעףפץצקרשת¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0' +
    'ÇüéâÂà¶çêëèïî‗À§ÉÈÊôËÏûù¤ÔÜ¢£ÙÛƒ¦´óú¨¸³¯Î⌐¬½¼¾«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0' +
    '°·∙√▒─│┼┤┬├┴┐┌└┘β∞φ±½¼≈«»ﻷﻸ��ﻻﻼ�\u00a0\u00adﺂ£¤ﺄ��ﺎﺏﺕﺙ،ﺝﺡﺥ٠١٢٣٤٥٦٧٨٩ﻑ؛ﺱﺵﺹ؟¢ﺀﺁﺃﺅﻊﺋﺍﺑﺓﺗﺛﺟﺣﺧﺩﺫﺭﺯﺳﺷﺻﺿﻁﻅﻋﻏ¦¬÷×ﻉـﻓﻗﻛﻟﻣﻧﻫﻭﻯﻳﺽﻌﻎﻍﻡﹽّﻥﻩﻬﻰﻲﻐﻕﻵﻶﻝﻙﻱ■�' +
    'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø₧ƒáíóúñÑªº¿⌐¬½¼¡«¤░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0' +
    '������Ά�·¬¦‘’Έ―ΉΊΪΌ��ΎΫ©Ώ²³ά£έήίϊΐόύΑΒΓΔΕΖΗ½ΘΙ«»░▒▓│┤ΚΛΜΝ╣║╗╝ΞΟ┐└┴┬├─┼ΠΡ╚╔╩╦╠═╬ΣΤΥΦΧΨΩαβγ┘┌█▄δε▀ζηθικλμνξοπρσςτ΄\u00ad±υφχ§ψ΅°¨ωϋΰώ■\u00a0';
  const tableStart = page * 128;
  return {
    decode(bytes) {
      const codes = new Uint16Array(Math.min(4096, bytes.length));
      let text = '';
      for (let offset = 0; offset < bytes.length; offset += codes.length) {
        const length = Math.min(codes.length, bytes.length - offset);
        for (let index = 0; index < length; index++) {
          const byte = bytes[offset + index];
          const code = byte < 128 ? byte : highBytes.charCodeAt(tableStart + byte - 128);
          if (fatal && code === 0xfffd) throw new TypeError('Undefined byte in CAD code page.');
          codes[index] = code;
        }
        text += String.fromCharCode(...codes.subarray(0, length));
      }
      return text;
    }
  };
}
