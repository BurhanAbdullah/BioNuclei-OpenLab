(function(){
      'use strict';
      var filter=document.getElementById('microscope-filter');
      var cards=Array.prototype.slice.call(document.querySelectorAll('#microscope-grid [data-vendor]'));
      if(!filter||!cards.length)return;
      filter.addEventListener('change',function(){
        var value=filter.value;
        cards.forEach(function(card){card.hidden=value!=='all'&&card.getAttribute('data-vendor')!==value;});
      });
    })();
